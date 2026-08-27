"use client";
// src/modules/calls/components/CallScreen.tsx
// DM Call Screen — Audio & Video calls (WhatsApp-style PiP mirror + 1-tap swap + audio playback guarantee)
import React, { useEffect, useRef, useState, useMemo } from "react";
import { useCallStore } from "@/store/callStore";
import CallControls from "./CallControls";
import { formatCallDuration } from "../utils/webrtc.utils";
import { User, Minimize2, MicOff, Mic, Monitor, ArrowLeftRight } from "lucide-react";

interface CallScreenProps {
  onEnd: () => void;
  onToggleMute: (muted: boolean) => void;
  onToggleVideo: (enabled: boolean) => void;
  onToggleScreenShare: (enabled: boolean) => void;
  onRaiseHand: (raised: boolean) => void;
  onSendReaction: (emoji: string) => void;
  onFlipCamera: () => void;
  onToggleSpeaker: (on: boolean) => void;
  onToggleMinimize: () => void;
  onMinimize: () => void;
}

export default function CallScreen({
  onEnd,
  onToggleMute,
  onToggleVideo,
  onToggleScreenShare,
  onRaiseHand,
  onSendReaction,
  onFlipCamera,
  onToggleSpeaker,
  onToggleMinimize,
  onMinimize,
}: CallScreenProps) {
  const activeCall = useCallStore((s) => s.activeCall);
  const status = useCallStore((s) => s.status);
  const localStream = useCallStore((s) => s.localStream);
  const screenStream = useCallStore((s) => s.screenStream);
  const isVideoEnabled = useCallStore((s) => s.isVideoEnabled);
  const isSpeakerOn = useCallStore((s) => s.isSpeakerOn);
  const isScreenSharing = useCallStore((s) => s.isScreenSharing);
  const callDurationSeconds = useCallStore((s) => s.callDurationSeconds);
  const participants = useCallStore((s) => s.participants);
  const reactions = useCallStore((s) => s.reactions);
  const isMuted = useCallStore((s) => s.isMuted);

  // Dedicated Audio Element for Remote Audio (Guarantees uninterrupted playback regardless of video visibility or swap)
  const remoteAudioRef = useRef<HTMLAudioElement>(null);

  // Video element refs for main and PiP
  const mainVideoRef = useRef<HTMLVideoElement>(null);
  const pipVideoRef = useRef<HTMLVideoElement>(null);

  // PiP drag + swap state
  const [pipPosition, setPipPosition] = useState({ x: 20, y: 80 });
  const [isSwapped, setIsSwapped] = useState(false);
  const dragging = useRef(false);
  const dragOffset = useRef({ x: 0, y: 0 });
  const didDrag = useRef(false);

  // Local media source: screen stream takes precedence if sharing
  const localSrc = isScreenSharing && screenStream ? screenStream : localStream;

  // Remote participant (DM call has exactly one remote participant)
  const remoteParticipant = useMemo(() => {
    return Object.values(participants)[0] || null;
  }, [participants]);

  const remoteStream = remoteParticipant?.stream || null;

  // ── Video Live Detection ──────────────────────────────────────────────────
  // Check if streams currently have active video tracks
  const localHasVideo = useMemo(() => {
    if (!localSrc) return false;
    const videoTracks = localSrc.getVideoTracks();
    return videoTracks.length > 0 && videoTracks.some((t) => t.enabled && t.readyState === "live");
  }, [localSrc, isVideoEnabled, isScreenSharing]);

  const remoteHasVideo = useMemo(() => {
    if (!remoteStream) return false;
    const videoTracks = remoteStream.getVideoTracks();
    return videoTracks.length > 0 && videoTracks.some((t) => t.enabled && t.readyState === "live");
  }, [remoteStream, remoteParticipant?.videoEnabled, remoteParticipant?.screenSharing]);

  // Main vs PiP Assignment
  // Default (isSwapped = false): Main = Remote, PiP = Self (mirror)
  // Swapped (isSwapped = true): Main = Self (mirror), PiP = Remote
  const isMainLocal = isSwapped;
  const mainStream = isMainLocal ? localSrc : remoteStream;
  const mainHasVideo = isMainLocal ? localHasVideo : remoteHasVideo;
  const isMainMirrored = isMainLocal && !isScreenSharing;

  const isPipLocal = !isSwapped;
  const pipStream = isPipLocal ? localSrc : remoteStream;
  const pipHasVideo = isPipLocal ? localHasVideo : remoteHasVideo;
  const isPipMirrored = isPipLocal && !isScreenSharing;
  const pipLabel = isPipLocal
    ? "You"
    : remoteParticipant?.firstName
    ? `${remoteParticipant.firstName}`.trim()
    : "Remote";

  const remoteIsScreenSharing = !isSwapped && Boolean(remoteParticipant?.screenSharing);
  const localIsScreenSharing = isSwapped && isScreenSharing;

  // ── 1. Remote Audio Playback (Guaranteed 2-way audio) ──────────────────────
  // Fix: pause + clear srcObject BEFORE assigning a new stream to prevent
  // AbortError: "play() interrupted by new load request"
  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!audio) return;

    if (audio.srcObject !== remoteStream) {
      // Step 1: abort any in-flight play() by pausing first
      audio.pause();
      audio.srcObject = null;

      if (remoteStream) {
        // Step 2: assign new stream and play
        audio.srcObject = remoteStream;
        audio
          .play()
          .then(() => {
            console.log("[CallScreen] Remote audio playback active");
          })
          .catch((err) => {
            // NotAllowedError is expected on some browsers until a user gesture;
            // AbortError would mean another load was triggered — both are benign here
            if (err?.name !== "AbortError") {
              console.warn("[CallScreen] Remote audio play caught:", err);
            }
          });
      }
    }
  }, [remoteStream]);

  // Reactively handle speaker toggle
  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = !isSpeakerOn;
    }
  }, [isSpeakerOn]);

  // ── 2. Attach Stream to Main Video Element ────────────────────────────────
  useEffect(() => {
    if (mainVideoRef.current) {
      const target = mainStream || null;
      if (mainVideoRef.current.srcObject !== target) {
        mainVideoRef.current.srcObject = target;
        if (target) {
          mainVideoRef.current.play().catch(() => {});
        }
      }
    }
  }, [mainStream]);

  // ── 3. Attach Stream to PiP Video Element ─────────────────────────────────
  useEffect(() => {
    if (pipVideoRef.current) {
      const target = pipStream || null;
      if (pipVideoRef.current.srcObject !== target) {
        pipVideoRef.current.srcObject = target;
        if (target) {
          pipVideoRef.current.play().catch(() => {});
        }
      }
    }
  }, [pipStream]);

  // ── PiP Drag Handling ─────────────────────────────────────────────────────
  const handleMouseDown = (e: React.MouseEvent) => {
    dragging.current = true;
    didDrag.current = false;
    dragOffset.current = { x: e.clientX - pipPosition.x, y: e.clientY - pipPosition.y };
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    dragging.current = true;
    didDrag.current = false;
    const t = e.touches[0];
    dragOffset.current = { x: t.clientX - pipPosition.x, y: t.clientY - pipPosition.y };
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!dragging.current) return;
    didDrag.current = true;
    const maxX = window.innerWidth - 160;
    const maxY = window.innerHeight - 220;
    setPipPosition({
      x: Math.min(Math.max(12, e.clientX - dragOffset.current.x), Math.max(12, maxX)),
      y: Math.min(Math.max(12, e.clientY - dragOffset.current.y), Math.max(12, maxY)),
    });
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!dragging.current) return;
    didDrag.current = true;
    const t = e.touches[0];
    const maxX = window.innerWidth - 160;
    const maxY = window.innerHeight - 220;
    setPipPosition({
      x: Math.min(Math.max(12, t.clientX - dragOffset.current.x), Math.max(12, maxX)),
      y: Math.min(Math.max(12, t.clientY - dragOffset.current.y), Math.max(12, maxY)),
    });
  };

  const handleMouseUp = () => {
    dragging.current = false;
  };

  // Swap Main ↔ PiP on tap
  const handlePipClick = () => {
    if (!didDrag.current) {
      setIsSwapped((prev) => !prev);
    }
  };

  useEffect(() => {
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("touchmove", handleTouchMove, { passive: true });
    window.addEventListener("touchend", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleMouseUp);
    };
  }, [pipPosition]);

  if (!activeCall || (status !== "active" && status !== "initiating" && status !== "ringing_outgoing")) return null;

  const isRinging = status === "initiating" || status === "ringing_outgoing";
  const remoteDisplayName = remoteParticipant
    ? `${remoteParticipant.firstName} ${remoteParticipant.lastName}`.trim() || "Contact"
    : activeCall.conversationName || "Contact";

  const remoteAvatar = remoteParticipant?.avatar || activeCall.conversationAvatar;

  return (
    <div className="fixed inset-0 z-[9998] bg-[#040810] flex flex-col select-none overflow-hidden">
      {/* ── Dedicated Hidden Remote Audio Element (Continuous Voice Playback) ── */}
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {/* ── Main View Area ─────────────────────────────────────────────────── */}
      <div className="flex-1 relative overflow-hidden bg-[#040810]">

        {isRinging ? (
          /* ── Ringing / Outgoing Connecting State ────────────────────────── */
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#0f1929] via-[#09101d] to-[#040810]">
            <div className="relative mb-8">
              <div className="absolute inset-[-32px] rounded-full border border-blue-500/20 animate-ping" style={{ animationDuration: "2s" }} />
              <div className="absolute inset-[-64px] rounded-full border border-blue-500/10 animate-pulse" />
              <div className="w-32 h-32 rounded-full overflow-hidden bg-gray-800 ring-4 ring-white/20 flex items-center justify-center shadow-2xl">
                {remoteAvatar ? (
                  <img src={remoteAvatar} alt="" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-blue-600 to-indigo-700 text-white text-5xl font-bold">
                    {remoteDisplayName.charAt(0).toUpperCase() || <User size={48} />}
                  </div>
                )}
              </div>
            </div>
            <h2 className="text-2xl font-bold text-white mb-2 tracking-wide">{remoteDisplayName}</h2>
            <p className="text-blue-400 font-medium animate-pulse text-sm flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-400 inline-block animate-ping" />
              {status === "initiating" ? "Connecting…" : "Calling…"}
            </p>
          </div>
        ) : (
          <>
            {/* ── Main Video (Remote video by default, or Local when swapped) ── */}
            <video
              ref={mainVideoRef}
              autoPlay
              playsInline
              muted // Always keep video muted; audio is handled by dedicated remoteAudioRef
              className={`absolute inset-0 w-full h-full object-cover transition-all duration-300 ${
                isMainMirrored ? "-scale-x-100" : "scale-x-100"
              } ${mainHasVideo ? "opacity-100 z-0" : "opacity-0 -z-10"}`}
            />

            {/* ── Avatar / Audio Fallback when Main Video is Off ───────────── */}
            {!mainHasVideo && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-gradient-to-br from-[#0f1929] via-[#09101d] to-[#040810] z-0">
                <div className="relative">
                  {/* Concentric Speaking Rings */}
                  {(!isMainLocal ? remoteParticipant?.speaking && !remoteParticipant?.muted : !isMuted) && (
                    <>
                      <div className="absolute inset-[-20px] rounded-full border-2 border-emerald-400/40 animate-ping opacity-75" />
                      <div className="absolute inset-[-40px] rounded-full border border-emerald-400/20 animate-pulse" />
                    </>
                  )}

                  <div className="w-32 h-32 rounded-full overflow-hidden ring-4 ring-white/20 bg-gray-800 shadow-2xl">
                    {isMainLocal ? (
                      <div className="w-full h-full flex items-center justify-center text-5xl font-bold bg-gradient-to-br from-emerald-500 to-teal-600 text-white">
                        You
                      </div>
                    ) : remoteAvatar ? (
                      <img src={remoteAvatar} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-5xl font-bold bg-gradient-to-br from-blue-600 to-purple-600 text-white">
                        {remoteDisplayName.charAt(0).toUpperCase() || <User size={48} />}
                      </div>
                    )}
                  </div>
                </div>

                <div className="text-center">
                  <h2 className="text-2xl font-bold text-white tracking-wide">
                    {isMainLocal ? "You" : remoteDisplayName}
                  </h2>
                  <p className="text-sm text-white/50 mt-1.5 flex items-center justify-center gap-1.5 font-mono">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse" />
                    {status === "active" ? formatCallDuration(callDurationSeconds) : "Connecting…"}
                  </p>

                  {/* Remote Muted / Speaking Status Badge */}
                  {!isMainLocal && remoteParticipant?.muted && (
                    <div className="mt-4 px-4 py-1.5 bg-red-500/20 border border-red-500/30 rounded-full flex items-center gap-2 text-red-300 mx-auto w-fit text-xs font-medium backdrop-blur-md">
                      <MicOff size={13} className="text-red-400" />
                      <span>Microphone Muted</span>
                    </div>
                  )}

                  {!isMainLocal && !remoteParticipant?.muted && remoteParticipant?.speaking && (
                    <div className="mt-4 px-4 py-1.5 bg-emerald-500/20 border border-emerald-500/30 rounded-full flex items-center gap-2 text-emerald-300 mx-auto w-fit text-xs font-medium animate-pulse backdrop-blur-md">
                      <Mic size={13} className="text-emerald-400" />
                      <span>Speaking…</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── Screen Share Banner ───────────────────────────────────────── */}
            {(remoteIsScreenSharing || localIsScreenSharing) && (
              <div className="absolute top-20 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-4 py-2 bg-blue-600/80 backdrop-blur-md rounded-full text-white text-xs font-semibold shadow-xl border border-blue-400/30 animate-fadeIn">
                <Monitor size={14} className="text-blue-200" />
                <span>
                  {remoteIsScreenSharing
                    ? `${remoteParticipant?.firstName || "Participant"} is sharing screen`
                    : "You are sharing screen"}
                </span>
              </div>
            )}
          </>
        )}

        {/* ── Top Bar Overlay ──────────────────────────────────────────────── */}
        <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 pt-5 pb-10 bg-gradient-to-b from-black/80 via-black/40 to-transparent z-20">
          <div>
            <p className="text-white font-bold text-base tracking-wide drop-shadow-md">
              {remoteDisplayName}
            </p>
            <p className="text-white/70 text-xs flex items-center gap-1.5 mt-0.5 font-medium drop-shadow">
              {status === "active" && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse" />
              )}
              {status === "active" ? formatCallDuration(callDurationSeconds) : "Connecting…"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Swap Feed Button (Top Shortcut) */}
            {!isRinging && (
              <button
                onClick={() => setIsSwapped((p) => !p)}
                className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 transition text-white/90 backdrop-blur-md border border-white/10"
                title="Swap screens (You ↔ Other)"
              >
                <ArrowLeftRight size={17} />
              </button>
            )}

            <button
              onClick={onMinimize}
              className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 transition text-white/90 backdrop-blur-md border border-white/10"
              title="Minimize call"
            >
              <Minimize2 size={17} />
            </button>
          </div>
        </div>

        {/* ── WhatsApp-Style Floating Picture-in-Picture (PiP) Window ─────── */}
        {!isRinging && (
          <div
            className="absolute w-32 h-44 sm:w-36 sm:h-48 rounded-2xl overflow-hidden ring-2 ring-white/30 cursor-pointer shadow-2xl z-30 bg-[#0f1929] select-none group transition-all duration-150 hover:ring-white/60 hover:scale-105 active:scale-95"
            style={{ left: pipPosition.x, top: pipPosition.y }}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            onClick={handlePipClick}
          >
            {/* PiP Video Element */}
            <video
              ref={pipVideoRef}
              autoPlay
              playsInline
              muted // Always muted in PiP
              className={`w-full h-full object-cover transition-all duration-300 ${
                isPipMirrored ? "-scale-x-100" : "scale-x-100"
              } ${pipHasVideo ? "opacity-100 block" : "opacity-0 hidden"}`}
            />

            {/* PiP Avatar Fallback */}
            {!pipHasVideo && (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1a2744] to-[#0f1929] p-3 text-center">
                <div className="w-14 h-14 rounded-full overflow-hidden mb-2 shadow-md">
                  {isPipLocal ? (
                    <div className="w-full h-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white text-xl font-bold">
                      You
                    </div>
                  ) : remoteAvatar ? (
                    <img src={remoteAvatar} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white text-xl font-bold">
                      {remoteDisplayName.charAt(0).toUpperCase() || "?"}
                    </div>
                  )}
                </div>
                <span className="text-white/80 text-xs font-semibold truncate max-w-full">
                  {pipLabel}
                </span>
              </div>
            )}

            {/* PiP Bottom Info Overlay */}
            <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between pointer-events-none">
              <span className="text-[10px] text-white/90 bg-black/60 backdrop-blur-md px-1.5 py-0.5 rounded-md font-medium">
                {pipLabel}
              </span>

              {/* Status Icons in PiP */}
              {isPipLocal && isMuted && (
                <div className="w-5 h-5 rounded-full bg-red-500/90 flex items-center justify-center shadow-md">
                  <MicOff size={10} className="text-white" />
                </div>
              )}
              {!isPipLocal && remoteParticipant?.muted && (
                <div className="w-5 h-5 rounded-full bg-red-500/90 flex items-center justify-center shadow-md">
                  <MicOff size={10} className="text-white" />
                </div>
              )}
              {!isPipLocal && !remoteParticipant?.muted && remoteParticipant?.speaking && (
                <div className="w-5 h-5 rounded-full bg-emerald-500/90 flex items-center justify-center animate-pulse shadow-md">
                  <Mic size={10} className="text-white" />
                </div>
              )}
            </div>

            {/* Hover Swap Indicator Badge */}
            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 backdrop-blur-[2px] pointer-events-none">
              <div className="flex items-center gap-1 bg-black/80 px-2.5 py-1 rounded-full text-white text-[11px] font-semibold border border-white/20 shadow-lg">
                <ArrowLeftRight size={12} />
                <span>Swap</span>
              </div>
            </div>
          </div>
        )}

        {/* ── Floating Reaction Emojis ─────────────────────────────────────── */}
        <div className="absolute left-1/2 -translate-x-1/2 bottom-28 flex flex-col-reverse items-center gap-2 pointer-events-none z-20">
          {reactions.map((r) => (
            <div key={r.id} className="text-4xl animate-float-up">
              {r.emoji}
            </div>
          ))}
        </div>
      </div>

      {/* ── Call Controls Bar ───────────────────────────────────────────────── */}
      <div className="flex items-center justify-center px-4 py-5 bg-[#040810] border-t border-white/5 flex-shrink-0 z-20">
        <CallControls
          onEnd={onEnd}
          onToggleMute={onToggleMute}
          onToggleVideo={onToggleVideo}
          onToggleScreenShare={onToggleScreenShare}
          onRaiseHand={onRaiseHand}
          onSendReaction={onSendReaction}
          onFlipCamera={onFlipCamera}
          onToggleSpeaker={onToggleSpeaker}
          onToggleMinimize={onToggleMinimize}
          isGroup={false}
        />
      </div>

      <style jsx>{`
        @keyframes float-up {
          0% {
            transform: translateY(0) scale(0.8);
            opacity: 1;
          }
          100% {
            transform: translateY(-80px) scale(1.2);
            opacity: 0;
          }
        }
        .animate-float-up {
          animation: float-up 3s ease-out forwards;
        }
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translate(-50%, -10px);
          }
          to {
            opacity: 1;
            transform: translate(-50%, 0);
          }
        }
        .animate-fadeIn {
          animation: fadeIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}</style>
    </div>
  );
}
