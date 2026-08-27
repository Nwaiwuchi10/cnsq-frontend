// src/modules/calls/hooks/useCallSignaling.ts
/**
 * useCallSignaling — the master call hook.
 *
 * Manages the entire call lifecycle:
 * - Connects to /calls Socket.IO namespace
 * - Handles incoming calls (ringing, accept, decline)
 * - Initiates outgoing calls
 * - Orchestrates WebRTC peer connections via useWebRTC
 * - Manages in-call controls (mute, video, screen share, raise hand, reactions)
 * - Duration timer
 *
 * Mount this ONCE globally in StaffLayout so it persists across navigation.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import io from 'socket.io-client';
import { useCallStore } from '@/store/callStore';
import { useMediaDevices } from './useMediaDevices';
import { useWebRTC } from './useWebRTC';
import { setupSpeakingDetection } from '../utils/webrtc.utils';

// ── Helper: decode JWT and extract user id ──────────────────────────────────
function getCurrentUserId(): number {
  try {
    const token = localStorage.getItem('user-token');
    if (!token) return 0;
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.staffId || payload.id || payload.sub || 0;
  } catch {
    return 0;
  }
}

// ── Helper: extract user info from JWT ──────────────────────────────────────
function getCurrentUserInfo(): { firstName: string; lastName: string; avatar?: string } {
  try {
    const token = localStorage.getItem('user-token');
    if (!token) return { firstName: '', lastName: '' };
    const payload = JSON.parse(atob(token.split('.')[1]));
    return {
      firstName: payload.firstName || payload.first_name || '',
      lastName: payload.lastName || payload.last_name || '',
      avatar: payload.photoUrl || payload.avatar || undefined,
    };
  } catch {
    return { firstName: '', lastName: '' };
  }
}

export function useCallSignaling() {
  const socketRef = useRef<ReturnType<typeof io> | null>(null);
  const durationTimerRef = useRef<NodeJS.Timeout | null>(null);
  const speakingCleanupRef = useRef<(() => void) | null>(null);
  // Track previous screen sharing state to detect browser-button stop
  const prevScreenSharingRef = useRef(false);
  const router = useRouter();
  // Bug 2 fix: deduplicate SDP answers to prevent 'Called in wrong state: stable' spam
  const processedAnswers = useRef<Set<string>>(new Set());

  const {
    status,
    setStatus,
    setActiveCall,
    setIncomingCall,
    incomingCall,
    activeCall,
    isMuted,
    isVideoEnabled,
    isScreenSharing,
    localStream,
    screenStream,
    addParticipant,
    updateParticipant,
    addReaction,
    setCallStartTime,
    tickDuration,
    resetCall,
    removeParticipant,
  } = useCallStore();

  const {
    startLocalMedia,
    toggleMute,
    toggleVideo,
    flipCamera,
    startScreenShare,
    stopScreenShare,
    stopAllMedia,
  } = useMediaDevices();

  const {
    createPeer,
    handleRemoteOffer,
    handleRemoteAnswer,
    handleIceCandidate,
    replaceVideoTrack,
    closePeer,
    closeAllPeers,
  } = useWebRTC(socketRef);

  // Keep latest callbacks in a ref to avoid stale closures in socket listeners
  const callbacksRef = useRef({
    createPeer,
    handleRemoteOffer,
    handleRemoteAnswer,
    handleIceCandidate,
    closePeer,
  });

  useEffect(() => {
    callbacksRef.current = {
      createPeer,
      handleRemoteOffer,
      handleRemoteAnswer,
      handleIceCandidate,
      closePeer,
    };
  }, [createPeer, handleRemoteOffer, handleRemoteAnswer, handleIceCandidate, closePeer]);

  // ─────────────────────────────── CONNECT ──────────────────────────────────

  useEffect(() => {
    const token = localStorage.getItem('user-token');
    if (!token) return;

    const socket = io(
      `${process.env.NEXT_PUBLIC_API_BASE_URL}/calls`,
      { query: { token } },
    );
    socketRef.current = socket;

    // ── Incoming call ──
    socket.on('call:incoming', (data: any) => {
      setIncomingCall(data);
      setStatus('ringing_incoming');
      playRingtone(true);
    });

    // ── Outgoing call confirmed ──
    socket.on('call:initiated', (_data: any) => {
      setStatus('ringing_outgoing');
    });

    // ── Someone accepted the call ──
    // CRITICAL FIX: Only update state — do NOT create peer connections here.
    // The new joiner will receive 'call:existing-participants' and initiate peers toward everyone.
    socket.on('call:accepted', async ({
      callId,
      userId,
      userInfo,
    }: {
      callId: string;
      userId: number;
      userInfo?: { firstName: string; lastName: string; avatar?: string | null };
    }) => {
      stopRingtone();

      const myUserId = getCurrentUserId();
      const state = useCallStore.getState();

      // Transition to active and start timer (always)
      setStatus('active');
      setCallStartTime(new Date());
      startDurationTimer();

      // Add the newly-joined participant to the UI (if it's not me)
      if (myUserId !== userId) {
        const existingParticipants = state.participants;
        const isVideo = state.activeCall?.type === 'video';
        if (!existingParticipants[userId]) {
          addParticipant({
            userId,
            firstName: userInfo?.firstName || '',
            lastName: userInfo?.lastName || '',
            avatar: userInfo?.avatar || null,
            muted: false,
            videoEnabled: isVideo,
            speaking: false,
            handRaised: false,
            screenSharing: false,
          });
        }
        // NOTE: We do NOT create peer connections here.
        // The new joiner will send offers to ALL existing participants via call:existing-participants.
        console.log(`[Signaling] call:accepted — new user ${userId} joined. Waiting for their offer.`);
      }
    });

    // ── CRITICAL: Sent ONLY to the user who just accepted ──
    // They learn who is already in the call and initiate peer connections to all.
    socket.on('call:existing-participants', async ({
      callId,
      participants,
    }: {
      callId: string;
      participants: Array<{ userId: number; firstName: string; lastName: string; avatar?: string | null }>;
    }) => {
      console.log(`[Signaling] Received existing-participants for call ${callId}:`, participants.map((p) => p.userId));

      const isVideo = useCallStore.getState().activeCall?.type === 'video';

      // Add all existing participants to the UI
      for (const p of participants) {
        addParticipant({
          userId: p.userId,
          firstName: p.firstName,
          lastName: p.lastName,
          avatar: p.avatar,
          muted: false,
          videoEnabled: isVideo,
          speaking: false,
          handRaised: false,
          screenSharing: false,
        });
      }

      // The new joiner acts as INITIATOR toward all existing participants (sends offers to all)
      for (const p of participants) {
        callbacksRef.current.createPeer(p.userId, callId, true /* we are initiator */);
      }
    });

    // ── Callee declined ──
    socket.on('call:declined', ({ callId: _cid, userId: _uid }: { callId: string; userId: number }) => {
      stopRingtone();
      const activeCallScope = useCallStore.getState().activeCall?.scope;
      if (!activeCallScope || activeCallScope === 'dm') {
        setStatus('ended');
        setTimeout(() => endAndReset(), 2000);
      }
      // Group call: ignore — other participants still in the call
    });

    // ── Call fully ended (0 participants remain OR DM ended) ──
    socket.on('call:ended', ({ callId: _cid }: { callId: string; durationSeconds: number; durationText: string }) => {
      stopRingtone();
      stopDurationTimer();
      setStatus('ended');
      setTimeout(() => endAndReset(), 3000);
    });

    // ── Missed call ──
    socket.on('call:missed', ({ callId: _cid }: { callId: string }) => {
      stopRingtone();
      setIncomingCall(null);
      setStatus('idle');
    });

    // ── WebRTC signaling ──
    socket.on('call:webrtc-offer', async ({ callId, fromUserId, sdp }: { callId: string; fromUserId: number; sdp: RTCSessionDescriptionInit }) => {
      await callbacksRef.current.handleRemoteOffer(fromUserId, callId, sdp);
    });

    socket.on('call:webrtc-answer', async ({ fromUserId, sdp }: { fromUserId: number; sdp: RTCSessionDescriptionInit }) => {
      // Bug 2 fix: deduplicate — the same answer can arrive multiple times if
      // socket listeners were registered more than once or server retries.
      const answerKey = `${fromUserId}:${sdp.sdp?.slice(0, 80) ?? 'unknown'}`;
      if (processedAnswers.current.has(answerKey)) {
        console.warn(`[Signaling] Duplicate answer from ${fromUserId} ignored.`);
        return;
      }
      processedAnswers.current.add(answerKey);
      // Clean up old keys after 30 s to avoid memory growth
      setTimeout(() => processedAnswers.current.delete(answerKey), 30_000);

      await callbacksRef.current.handleRemoteAnswer(fromUserId, sdp);
    });

    socket.on('call:ice-candidate', async ({ fromUserId, candidate }: { fromUserId: number; candidate: RTCIceCandidateInit }) => {
      await callbacksRef.current.handleIceCandidate(fromUserId, candidate);
    });

    // ── In-call control events ──
    socket.on('call:peer-muted', ({ userId, muted }: { userId: number; muted: boolean }) => {
      updateParticipant(userId, { muted });
    });

    socket.on('call:peer-video', ({ userId, videoEnabled }: { userId: number; videoEnabled: boolean }) => {
      updateParticipant(userId, { videoEnabled });
    });

    socket.on('call:peer-screen', ({ userId, sharing }: { userId: number; sharing: boolean }) => {
      updateParticipant(userId, { screenSharing: sharing });
      console.log(`[Signaling] User ${userId} screen sharing: ${sharing}`);
    });

    socket.on('call:hand-raised', ({ userId, raised }: { userId: number; raised: boolean }) => {
      updateParticipant(userId, { handRaised: raised });
    });

    socket.on('call:peer-speaking', ({ userId, speaking }: { userId: number; speaking: boolean }) => {
      updateParticipant(userId, { speaking });
    });

    socket.on('call:reaction', ({ userId, emoji }: { userId: number; emoji: string }) => {
      addReaction({ userId, emoji });
    });

    socket.on('call:participant-added', ({ callId, participant }: { callId: string; participant: any }) => {
      const currentActiveCall = useCallStore.getState().activeCall;
      if (currentActiveCall?.callId === callId) {
        addParticipant({
          userId: participant.userId,
          firstName: participant.firstName,
          lastName: participant.lastName,
          avatar: participant.avatar,
          muted: false,
          videoEnabled: true,
          speaking: false,
          handRaised: false,
          screenSharing: false,
        });
      }
    });

    // ── We were removed from the call by the initiator ──
    socket.on('call:removed', ({ callId }: { callId: string }) => {
      const currentActiveCall = useCallStore.getState().activeCall;
      if (currentActiveCall?.callId === callId) {
        stopDurationTimer();
        closeAllPeers();
        stopAllMedia();
        setStatus('ended');
        setTimeout(() => endAndReset(), 1500);
      }
    });

    // ── A participant left the group call (call continues for others) ──
    socket.on('call:left', ({ callId, userId }: { callId: string; userId: number }) => {
      const currentActiveCall = useCallStore.getState().activeCall;
      if (currentActiveCall?.callId === callId) {
        callbacksRef.current.closePeer(userId);
        console.log(`[Signaling] User ${userId} left call ${callId}. Call continues.`);
      }
    });

    socket.on('call:network-quality', ({ userId, hasPoorConnection }: { userId: number; hasPoorConnection: boolean }) => {
      updateParticipant(userId, { hasPoorConnection });
    });

    return () => {
      socket.disconnect();
      stopRingtone();
      stopDurationTimer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─────────────────────────────── SPEAKING DETECTION ───────────────────────

  useEffect(() => {
    if (localStream && status === 'active') {
      speakingCleanupRef.current?.();
      speakingCleanupRef.current = setupSpeakingDetection(
        localStream,
        (speaking) => {
          if (socketRef.current && activeCall) {
            socketRef.current.emit('call:speaking', {
              callId: activeCall.callId,
              speaking,
            });
          }
        },
      );
    }
    return () => {
      speakingCleanupRef.current?.();
    };
  }, [localStream, status]);

  // ─────────────────── SCREEN SHARE — AUTO-STOP DETECTION ───────────────────
  // When user clicks the browser's "Stop sharing" button, isScreenSharing drops
  // to false without going through handleScreenShare. Detect this and clean up.

  useEffect(() => {
    const wasSharing = prevScreenSharingRef.current;
    prevScreenSharingRef.current = isScreenSharing;

    if (wasSharing && !isScreenSharing && status === 'active') {
      // Screen sharing was stopped externally (browser button)
      const callId = useCallStore.getState().activeCall?.callId;
      const cameraStream = useCallStore.getState().localStream;

      console.log('[Signaling] Screen share stopped externally. Restoring camera track.');

      // Restore camera video track in all peer connections (or null if audio-only)
      replaceVideoTrack(cameraStream, callId);

      // Notify all other participants
      if (socketRef.current && callId) {
        socketRef.current.emit('call:screen-share', { callId, sharing: false });
      }
    }
  }, [isScreenSharing, status]);

  // ─────────────────────────────── RING SOUND ───────────────────────────────

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playRingtone = (incoming: boolean) => {
    try {
      stopRingtone();
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(incoming ? 440 : 480, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      osc.start();
      (window as any).__callRingCtx = ctx;
      (window as any).__callRingOsc = osc;
    } catch (e) {}
  };

  const stopRingtone = () => {
    try {
      (window as any).__callRingOsc?.stop();
      const ctx = (window as any).__callRingCtx as AudioContext | undefined;
      // Bug 3 fix: only call close() when not already closed
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
      (window as any).__callRingOsc = null;
      (window as any).__callRingCtx = null;
    } catch (e) {}
  };

  // ─────────────────────────────── DURATION TIMER ───────────────────────────

  const startDurationTimer = () => {
    stopDurationTimer();
    durationTimerRef.current = setInterval(() => {
      tickDuration();
    }, 1000);
  };

  const stopDurationTimer = () => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
  };

  // ─────────────────────────────── ACTIONS ──────────────────────────────────

  /**
   * Initiate a call from DM or Channel
   */
  const initiateCall = useCallback(
    async (
      conversationId: string,
      type: 'audio' | 'video',
      scope: 'dm' | 'group',
      conversationName?: string,
      conversationAvatar?: string,
    ) => {
      if (status !== 'idle') return;

      setStatus('initiating');

      const stream = await startLocalMedia(type === 'video');
      if (!stream) {
        setStatus('idle');
        return;
      }

      const myUserId = getCurrentUserId();

      setActiveCall({
        callId: '',
        type,
        scope,
        conversationId,
        conversationName,
        conversationAvatar,
        startedAt: null,
        initiatorId: myUserId,
      });

      socketRef.current?.emit('call:initiate', { conversationId, type, scope });

      socketRef.current?.once('call:initiated', (data: { callId: string; initiatorId?: number }) => {
        setActiveCall({
          callId: data.callId,
          type,
          scope,
          conversationId,
          conversationName,
          conversationAvatar,
          startedAt: null,
          initiatorId: data.initiatorId || myUserId,
        });
      });
    },
    [status, startLocalMedia, setStatus, setActiveCall],
  );

  /**
   * Accept an incoming call
   */
  const acceptCall = useCallback(
    async (callId: string) => {
      const incoming = incomingCall;
      if (!incoming) return;

      stopRingtone();

      const stream = await startLocalMedia(incoming.type === 'video');
      if (!stream) return;

      setActiveCall({
        callId,
        type: incoming.type,
        scope: incoming.scope,
        conversationId: incoming.conversationId,
        conversationName: incoming.conversationName,
        startedAt: null,
        initiatorId: (incoming as any).initiatorId || incoming.caller.id,
      });

      setIncomingCall(null);
      setStatus('active');
      setCallStartTime(new Date());
      startDurationTimer();

      const userInfo = getCurrentUserInfo();
      socketRef.current?.emit('call:accept', { callId, userInfo });
    },
    [incomingCall, startLocalMedia, setActiveCall, setIncomingCall, setStatus, setCallStartTime],
  );

  /**
   * Decline an incoming call
   */
  const declineCall = useCallback(
    (callId: string) => {
      stopRingtone();
      socketRef.current?.emit('call:decline', { callId });
      setIncomingCall(null);
      setStatus('idle');
    },
    [setIncomingCall, setStatus],
  );

  /**
   * End / Leave the active call
   * - DM: ends for both sides
   * - Group: just removes this user; others stay until last person leaves
   */
  const endCall = useCallback(() => {
    if (!activeCall?.callId) return;
    socketRef.current?.emit('call:end', { callId: activeCall.callId });
    stopDurationTimer();
    closeAllPeers();
    stopAllMedia();
    setStatus('ended');
    setTimeout(() => endAndReset(), 1500);
  }, [activeCall, closeAllPeers, stopAllMedia, setStatus]);

  const endAndReset = useCallback(() => {
    stopDurationTimer();
    speakingCleanupRef.current?.();

    // Capture scope BEFORE resetting call state
    const endedScope = useCallStore.getState().activeCall?.scope;

    closeAllPeers();
    stopAllMedia();
    resetCall();

    // ── Chat page reload for DM calls ──
    // When a direct call ends, both participants reload their /chat page so
    // the conversation list and call history refresh automatically.
    if (endedScope === 'dm' && typeof window !== 'undefined') {
      if (window.location.pathname.startsWith('/chat')) {
        // router.refresh() re-fetches server components without a full page reload
        router.refresh();
      }
    }
  }, [closeAllPeers, stopAllMedia, resetCall, router]);

  /**
   * Toggle mute
   */
  const handleToggleMute = useCallback(
    (muted: boolean) => {
      toggleMute(muted);
      if (activeCall?.callId) {
        socketRef.current?.emit('call:mute-toggle', { callId: activeCall.callId, muted });
      }
    },
    [toggleMute, activeCall],
  );

  /**
   * Toggle video
   */
  const handleToggleVideo = useCallback(
    (enabled: boolean) => {
      toggleVideo(enabled);
      if (activeCall?.callId) {
        socketRef.current?.emit('call:video-toggle', { callId: activeCall.callId, videoEnabled: enabled });
      }
    },
    [toggleVideo, activeCall],
  );

  /**
   * Start/stop screen share.
   * Replaces video track in all peer connections (works even for audio-only calls).
   */
  const handleScreenShare = useCallback(
    async (enable: boolean) => {
      const callId = activeCall?.callId;

      if (enable) {
        const screenSrc = await startScreenShare();
        if (screenSrc && callId) {
          // Replace (or add) the video track in all peer connections with the screen
          await replaceVideoTrack(screenSrc, callId);
          socketRef.current?.emit('call:screen-share', { callId, sharing: true });
          console.log('[Signaling] Screen share started — track sent to peers');
        }
      } else {
        // Stop screen sharing — restore camera track (or null for audio-only)
        stopScreenShare();
        const cameraStream = useCallStore.getState().localStream;
        if (callId) {
          await replaceVideoTrack(cameraStream, callId);
          socketRef.current?.emit('call:screen-share', { callId, sharing: false });
          console.log('[Signaling] Screen share stopped — camera track restored');
        }
      }
    },
    [startScreenShare, stopScreenShare, replaceVideoTrack, activeCall],
  );

  /**
   * Flip camera and replace track in WebRTC
   */
  const handleFlipCamera = useCallback(async () => {
    await flipCamera();
    const stream = useCallStore.getState().localStream;
    if (stream && activeCall?.callId) {
      await replaceVideoTrack(stream, activeCall.callId);
    }
  }, [flipCamera, replaceVideoTrack, activeCall]);

  /**
   * Raise / lower hand
   */
  const handleRaiseHand = useCallback(
    (raised: boolean) => {
      socketRef.current?.emit('call:raise-hand', { callId: activeCall?.callId, raised });
    },
    [activeCall],
  );

  /**
   * Send in-call emoji reaction
   */
  const sendReaction = useCallback(
    (emoji: string) => {
      socketRef.current?.emit('call:reaction', { callId: activeCall?.callId, emoji });
    },
    [activeCall],
  );

  /**
   * Invite a participant to an active group call (initiator only)
   */
  const inviteParticipant = useCallback(
    (targetUserId: number) => {
      if (activeCall?.callId) {
        socketRef.current?.emit('call:add-participant', {
          callId: activeCall.callId,
          targetUserId,
        });
      }
    },
    [activeCall],
  );

  /**
   * Kick / remove a participant from an active group call (initiator only)
   */
  const kickParticipant = useCallback(
    (targetUserId: number) => {
      if (activeCall?.callId) {
        socketRef.current?.emit('call:remove-participant', {
          callId: activeCall.callId,
          targetUserId,
        });
      }
    },
    [activeCall],
  );

  return {
    initiateCall,
    acceptCall,
    declineCall,
    endCall,
    inviteParticipant,
    kickParticipant,
    handleToggleMute,
    handleToggleVideo,
    handleScreenShare,
    handleFlipCamera,
    handleRaiseHand,
    sendReaction,
  };
}
