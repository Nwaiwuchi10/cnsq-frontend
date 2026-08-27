// src/modules/calls/hooks/useWebRTC.ts
import { useCallback, useRef } from 'react';
import { useCallStore } from '@/store/callStore';
import { createPeerConnection } from '../utils/webrtc.utils';

/**
 * useWebRTC — manages P2P WebRTC peer connections for DM and group calls.
 *
 * For DM calls: 1 peer connection (caller ↔ callee)
 * For group calls: mesh — each participant connects to all others
 */
export function useWebRTC(socketRef: React.RefObject<any>) {
  // peerConnections: Map<userId, RTCPeerConnection>
  const peerConnections = useRef<Map<number, RTCPeerConnection>>(new Map());
  // pendingIceCandidates: Map<userId, RTCIceCandidateInit[]>
  const pendingIceCandidates = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());

  const setParticipantStream = useCallStore((s) => s.setParticipantStream);
  const removeParticipant = useCallStore((s) => s.removeParticipant);
  const setLocalPoorConnection = useCallStore((s) => s.setLocalPoorConnection);

  /**
   * Drain and apply all queued ICE candidates for a peer once remote description is set
   */
  const flushPendingCandidates = async (userId: number, pc: RTCPeerConnection) => {
    const pending = pendingIceCandidates.current.get(userId);
    if (pending && pending.length > 0) {
      console.log(`[WebRTC] Flushing ${pending.length} pending ICE candidates for peer ${userId}`);
      pendingIceCandidates.current.delete(userId);
      for (const candidate of pending) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
          console.error(`[WebRTC] Error adding queued ICE candidate for peer ${userId}:`, e);
        }
      }
    }
  };

  /**
   * Create a peer connection to a specific remote user
   * and set up ICE / track relay via socket
   */
  const createPeer = useCallback(
    (
      targetUserId: number,
      callId: string,
      isInitiator: boolean,
    ): RTCPeerConnection => {
      // Clean up existing connection if any
      const existing = peerConnections.current.get(targetUserId);
      if (existing) {
        existing.close();
        peerConnections.current.delete(targetUserId);
      }

      const pc = createPeerConnection();

      // Add ALL local tracks to peer connection (audio + video if available)
      const currentLocalStream = useCallStore.getState().localStream;
      if (currentLocalStream) {
        currentLocalStream.getTracks().forEach((track) => {
          pc.addTrack(track, currentLocalStream);
        });
      }

      // ICE candidate — relay via socket
      pc.onicecandidate = ({ candidate }) => {
        if (candidate && socketRef.current) {
          socketRef.current.emit('call:ice-candidate', {
            callId,
            targetUserId,
            candidate: candidate.toJSON(),
          });
        }
      };

      // When remote tracks arrive — store stream in Zustand
      // This fires for EVERY new track (audio, video, screen share)
      pc.ontrack = (event) => {
        let stream = event.streams?.[0];
        if (!stream) {
          const existingStream = useCallStore.getState().participants[targetUserId]?.stream;
          if (existingStream) {
            if (!existingStream.getTracks().some((t) => t.id === event.track.id)) {
              existingStream.addTrack(event.track);
            }
            stream = existingStream;
          } else {
            stream = new MediaStream([event.track]);
          }
        }
        setParticipantStream(targetUserId, stream);
        console.log(`[WebRTC] Track received from ${targetUserId}: kind=${event.track.kind}, id=${event.track.id}`);
      };

      // ── Negotiation needed — handle mid-call renegotiation (e.g., adding screen share track) ──
      pc.onnegotiationneeded = async () => {
        // Only the "local initiator" side should renegotiate to avoid glare
        if (!isInitiator) return;
        try {
          if (pc.signalingState !== 'stable') return; // avoid glare
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: true,
          });
          if (pc.signalingState !== 'stable') return;
          await pc.setLocalDescription(offer);
          if (socketRef.current && pc.localDescription) {
            socketRef.current.emit('call:webrtc-offer', {
              callId,
              targetUserId,
              sdp: pc.localDescription,
            });
          }
        } catch (e) {
          console.error('[WebRTC] Renegotiation failed:', e);
        }
      };

      // Connection state logging & network quality monitoring
      pc.onconnectionstatechange = () => {
        console.log(`[WebRTC] Peer ${targetUserId} connection: ${pc.connectionState}`);
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setLocalPoorConnection(true);
          if (socketRef.current) {
            socketRef.current.emit('call:network-quality', { callId, hasPoorConnection: true });
          }
          // Attempt restart ICE
          try { pc.restartIce(); } catch (e) { console.warn('[WebRTC] ICE restart failed:', e); }
        } else if (pc.connectionState === 'connected') {
          setLocalPoorConnection(false);
          if (socketRef.current) {
            socketRef.current.emit('call:network-quality', { callId, hasPoorConnection: false });
          }
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'disconnected') {
          setLocalPoorConnection(true);
          socketRef.current?.emit('call:network-quality', { callId, hasPoorConnection: true });
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          setLocalPoorConnection(false);
          socketRef.current?.emit('call:network-quality', { callId, hasPoorConnection: false });
        }
      };

      peerConnections.current.set(targetUserId, pc);

      // If we are the initiator — create and send offer
      if (isInitiator) {
        pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        })
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (socketRef.current && pc.localDescription) {
              socketRef.current.emit('call:webrtc-offer', {
                callId,
                targetUserId,
                sdp: pc.localDescription,
              });
            }
          })
          .catch((e) => console.error('[WebRTC] Offer failed:', e));
      }

      return pc;
    },
    [socketRef, setParticipantStream, setLocalPoorConnection],
  );

  /**
   * Handle incoming SDP offer from a remote peer
   */
  const handleRemoteOffer = useCallback(
    async (
      fromUserId: number,
      callId: string,
      sdp: RTCSessionDescriptionInit,
    ) => {
      let pc = peerConnections.current.get(fromUserId);
      if (!pc) {
        pc = createPeer(fromUserId, callId, false);
      }

      try {
        // Handle offer when in wrong state (can happen with renegotiation)
        if (pc.signalingState !== 'stable') {
          console.warn('[WebRTC] Received offer in non-stable state, rolling back...');
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        // Flush any queued ICE candidates that arrived before offer was set
        await flushPendingCandidates(fromUserId, pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        if (socketRef.current && pc.localDescription) {
          socketRef.current.emit('call:webrtc-answer', {
            callId,
            targetUserId: fromUserId,
            sdp: pc.localDescription,
          });
        }
      } catch (e) {
        console.error('[WebRTC] Handle offer failed:', e);
      }
    },
    [createPeer, socketRef],
  );

  /**
   * Handle incoming SDP answer from a remote peer
   */
  const handleRemoteAnswer = useCallback(
    async (fromUserId: number, sdp: RTCSessionDescriptionInit) => {
      const pc = peerConnections.current.get(fromUserId);
      if (!pc) return;
      try {
        if (pc.signalingState !== 'have-local-offer') {
          console.warn(`[WebRTC] Ignoring answer from ${fromUserId}, not in have-local-offer state: ${pc.signalingState}`);
          return;
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        // Flush any queued ICE candidates that arrived before answer was set
        await flushPendingCandidates(fromUserId, pc);
      } catch (e) {
        console.error('[WebRTC] Handle answer failed:', e);
      }
    },
    [],
  );

  /**
   * Handle incoming ICE candidate — queue if not ready
   */
  const handleIceCandidate = useCallback(
    async (fromUserId: number, candidate: RTCIceCandidateInit) => {
      if (!candidate) return;
      const pc = peerConnections.current.get(fromUserId);
      if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
          console.error('[WebRTC] Add ICE candidate failed:', e);
        }
      } else {
        console.log(`[WebRTC] Queuing early ICE candidate for peer ${fromUserId}`);
        const queue = pendingIceCandidates.current.get(fromUserId) || [];
        queue.push(candidate);
        pendingIceCandidates.current.set(fromUserId, queue);
      }
    },
    [],
  );

  /**
   * Replace or add local video track in all peer connections.
   *
   * Used for:
   *   - Starting screen share (replaces camera video with screen video)
   *   - Stopping screen share (restores camera video)
   *   - Flipping camera
   *
   * @param newStream  The new stream containing the video track to use. Pass null to stop video.
   * @param callId     Required when adding a new track (for renegotiation in audio-only calls).
   */
  const replaceVideoTrack = useCallback(
    async (newStream: MediaStream | null, callId?: string) => {
      const newTrack = newStream ? newStream.getVideoTracks()[0] ?? null : null;

      for (const [peerId, pc] of peerConnections.current.entries()) {
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');

        if (videoSender) {
          // ── Case 1: Already has a video sender — just replace the track ──
          // replaceTrack does NOT require renegotiation (RFC 8829)
          try {
            await videoSender.replaceTrack(newTrack);
            console.log(`[WebRTC] replaceTrack to peer ${peerId}: ${newTrack ? 'new video' : 'null (no video)'}`);
          } catch (e) {
            console.error('[WebRTC] replaceTrack failed:', e);
          }
        } else if (newTrack && newStream && callId) {
          // ── Case 2: No video sender yet (audio-only call) → addTrack triggers onnegotiationneeded ──
          // onnegotiationneeded will handle the re-offer automatically if isInitiator.
          // For non-initiators, we need to manually trigger renegotiation.
          try {
            pc.addTrack(newTrack, newStream);
            console.log(`[WebRTC] addTrack (new video sender) to peer ${peerId}`);
            if (pc.signalingState === 'stable') {
              const offer = await pc.createOffer({
                offerToReceiveAudio: true,
                offerToReceiveVideo: true,
              });
              await pc.setLocalDescription(offer);
              if (socketRef.current && pc.localDescription) {
                socketRef.current.emit('call:webrtc-offer', {
                  callId,
                  targetUserId: peerId,
                  sdp: pc.localDescription,
                });
              }
            }
          } catch (e) {
            console.error('[WebRTC] addTrack/renegotiate failed:', e);
          }
        }
      }
    },
    [socketRef],
  );

  /**
   * Close peer connection for a specific user (left the call)
   */
  const closePeer = useCallback(
    (userId: number) => {
      const pc = peerConnections.current.get(userId);
      if (pc) {
        pc.close();
        peerConnections.current.delete(userId);
      }
      pendingIceCandidates.current.delete(userId);
      removeParticipant(userId);
    },
    [removeParticipant],
  );

  /**
   * Close ALL peer connections (call ended)
   */
  const closeAllPeers = useCallback(() => {
    peerConnections.current.forEach((pc) => pc.close());
    peerConnections.current.clear();
    pendingIceCandidates.current.clear();
  }, []);

  return {
    peerConnections,
    createPeer,
    handleRemoteOffer,
    handleRemoteAnswer,
    handleIceCandidate,
    replaceVideoTrack,
    closePeer,
    closeAllPeers,
  };
}
