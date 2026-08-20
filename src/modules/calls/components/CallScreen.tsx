"use client";
// src/modules/calls/components/CallScreen.tsx
// DM Call Screen — audio-only and video calls (WhatsApp-style PiP + screen share)
import React, { useEffect, useRef, useState } from "react";
import { useCallStore } from "@/store/callStore";
import CallControls from "./CallControls";
import { formatCallDuration } from "../utils/webrtc.utils";
import { User, Minimize2, MicOff, Mic, Monitor } from "lucide-react";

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

  // Video element refs
  const mainVideoRef = useRef<HTMLVideoElement>(null);
  const pipVideoRef = useRef<HTMLVideoElement>(null);

  // PiP drag + swap state
  const [pipPosition, setPipPosition] = useState({ x: 16, y: 16 });
  const [isSwapped, setIsSwapped] = useState(false);
  const dragging = useRef(false);
  const dragOffset = useRef({ x: 0, y: 0 });
  const didDrag = useRef(false);

  // Determine local source: screen share takes priority
  const localSrc = isScreenSharing && screenStream ? screenStream : localStream;

  // Get the remote participant (only one in DM)
  const remoteParticipant = Object.values(participants)[0];
  const remoteStream = remoteParticipant?.stream;

  // ── Video visibility logic ────────────────────────────────────────────────
  // "Has video" = either camera video is on, OR screen is being shared
  const localHasVideo = (isVideoEnabled || isScreenSharing) && !!localSrc;
  const remoteHasVideo = (remoteParticipant?.videoEnabled || remoteParticipant?.screenSharing) && !!remoteStream;

  // Main view: when swapped → local; otherwise → remote
  const mainStream = isSwapped ? localSrc : remoteStream;
  const mainHasVideo = isSwapped ? localHasVideo : remoteHasVideo;
  const remoteIsScreenSharing = !isSwapped && remoteParticipant?.screenSharing;
  const localIsScreenSharing = isSwapped && isScreenSharing;

  // PiP: opposite of main
  const pipStream = isSwapped ? remoteStream : localSrc;
  const pipHasVideo = isSwapped ? remoteHasVideo : localHasVideo;
  const pipLabel = isSwapped
    ? (remoteParticipant ? `${remoteParticipant.firstName}`.trim() : "Remote")
    : "You";

  // ── Attach streams to video elements ─────────────────────────────────────
  useEffect(() => {
    if (mainVideoRef.current) {
      const stream = mainStream || null;
      if (mainVideoRef.current.srcObject !== stream) {
        mainVideoRef.current.srcObject = stream;
        if (stream) {
          mainVideoRef.current.play().catch(() => {});
        }
      }
    }
  }, [mainStream]);

  useEffect(() => {
    if (pipVideoRef.current) {
      const stream = pipStream || null;
      if (pipVideoRef.current.srcObject !== stream) {
        pipVideoRef.current.srcObject = stream;
        if (stream) {
          pipVideoRef.current.play().catch(() => {});
        }
      }
    }
  }, [pipStream]);

  // ── Speaker toggle: update muted prop reactively ─────────────────────────
  useEffect(() => {
    if (mainVideoRef.current && !isSwapped) {
      // Main view = remote audio → follow isSpeakerOn
      mainVideoRef.current.muted = !isSpeakerOn;
    }
    if (pipVideoRef.current && isSwapped) {
      // PiP = remote when swapped → follow isSpeakerOn
      pipVideoRef.current.muted = !isSpeakerOn;
    }
  }, [isSpeakerOn, isSwapped]);

  // ── PiP drag handlers (mouse) ─────────────────────────────────────────────
  const handleMouseDown = (e: React.MouseEvent) => {
    dragging.current = true;
    didDrag.current = false;
    dragOffset.current = { x: e.clientX - pipPosition.x, y: e.clientY - pipPosition.y };
  };

  // ── PiP drag handlers (touch) ─────────────────────────────────────────────
  const handleTouchStart = (e: React.TouchEvent) => {
    dragging.current = true;
    didDrag.current = false;
    const t = e.touches[0];
    dragOffset.current = { x: t.clientX - pipPosition.x, y: t.clientY - pipPosition.y };
  };

  const handleMouseMove = (e: MouseEvent) => {
    if (!dragging.current) return;
    didDrag.current = true;
    setPipPosition({
      x: Math.max(0, e.clientX - dragOffset.current.x),
      y: Math.max(0, e.clientY - dragOffset.current.y),
    });
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!dragging.current) return;
    didDrag.current = true;
    const t = e.touches[0];
    setPipPosition({
      x: Math.max(0, t.clientX - dragOffset.current.x),
      y: Math.max(0, t.clientY - dragOffset.current.y),
    });
  };

  const handleMouseUp = () => { dragging.current = false; };

  // Tap on PiP (no drag) → swap main ↔ PiP
  const handlePipClick = () => {
    if (!didDrag.current) setIsSwapped((prev) => !prev);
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

  return (
    <div className="fixed inset-0 z-[9998] bg-[#040810] flex flex-col">
      {/* ── Main view area ──────────────────────────────────────────────────── */}
      <div className="flex-1 relative overflow-hidden">

        {isRinging ? (
          /* ── Ringing/Connecting state ──────────────────────────────────── */
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#0f1929] to-[#040810]">
            <div className="relative mb-8">
              <div className="absolute inset-[-28px] rounded-full border border-white/10 animate-pulse" />
              <div className="absolute inset-[-56px] rounded-full border border-white/5 animate-pulse" style={{ animationDelay: "0.6s" }} />
              <div className="w-32 h-32 rounded-full overflow-hidden bg-gray-800 ring-4 ring-white/20 flex items-center justify-center">
                {activeCall.conversationAvatar ? (
                  <img src={activeCall.conversationAvatar} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-5xl font-bold text-white/40">
                    {activeCall.conversationName?.charAt(0).toUpperCase() || <User size={48} />}
                  </span>
                )}
              </div>
            </div>
            <h2 className="text-2xl font-semibold text-white mb-2">{activeCall.conversationName || "Contact"}</h2>
            <p className="text-gray-400 animate-pulse text-sm">
              {status === "initiating" ? "Connecting…" : "Calling…"}
            </p>
          </div>
        ) : (
          <>
            {/* ── Main video element (always mounted so audio plays) ────── */}
            <video
              ref={mainVideoRef}
              autoPlay
              playsInline
              // Local video → always mute to prevent echo. Remote → follow speaker.
              muted={isSwapped ? true : !isSpeakerOn}
              className={`absolute inset-0 w-full h-full object-cover ${mainHasVideo ? "opacity-100" : "opacity-0"}`}
            />

            {/* ── Avatar fallback when no main video ────────────────────── */}
            {!mainHasVideo && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-gradient-to-br from-[#0f1929] to-[#040810]">
                <div className="relative">
                  <div className="absolute inset-[-24px] rounded-full border border-white/10 animate-pulse" />
                  <div className="absolute inset-[-48px] rounded-full border border-white/5 animate-pulse" style={{ animationDelay: "0.5s" }} />
                  <div className="w-28 h-28 rounded-full overflow-hidden ring-4 ring-white/20 bg-gray-800">
                    {remoteParticipant?.avatar || activeCall.conversationAvatar ? (
                      <img
                        src={(isSwapped ? undefined : (remoteParticipant?.avatar || activeCall.conversationAvatar)) || ""}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-4xl font-bold bg-gradient-to-br from-blue-500 to-purple-600 text-white">
                        {isSwapped ? "Y" : (remoteParticipant?.firstName?.charAt(0)?.toUpperCase() || <User size={40} />)}
                      </div>
                    )}
                  </div>
                </div>
                <div className="text-center">
                  <h2 className="text-2xl font-bold text-white">
                    {isSwapped ? "You" : (remoteParticipant ? `${remoteParticipant.firstName} ${remoteParticipant.lastName}`.trim() : activeCall.conversationName)}
                  </h2>
                  <p className="text-sm text-white/50 mt-1">
                    {status === "active" ? formatCallDuration(callDurationSeconds) : "Connecting…"}
                  </p>
                  {remoteParticipant?.muted && !isSwapped && (
                    <div className="mt-3 px-4 py-2 bg-black/50 rounded-full flex items-center gap-2 text-white mx-auto w-fit">
                      <MicOff size={14} className="text-red-400" />
                      <span className="text-sm">Muted</span>
                    </div>
                  )}
                  {!remoteParticipant?.muted && remoteParticipant?.speaking && !isSwapped && (
                    <div className="mt-3 px-4 py-2 bg-black/50 rounded-full flex items-center gap-2 text-white mx-auto w-fit">
                      <Mic size={14} className="text-green-400 animate-pulse" />
                      <span className="text-sm">Speaking</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ── Screen share badge on main view ──────────────────────── */}
            {(remoteIsScreenSharing || localIsScreenSharing) && (
              <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 bg-blue-500/80 backdrop-blur-sm rounded-full text-white text-xs font-semibold shadow-lg">
                <Monitor size={13} />
                {remoteIsScreenSharing
                  ? `${remoteParticipant?.firstName || "Remote"} is sharing screen`
                  : "You are sharing screen"}
              </div>
            )}
          </>
        )}

        {/* ── Top bar overlay ─────────────────────────────────────────────── */}
        <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-4 pt-4 pb-8 bg-gradient-to-b from-black/70 to-transparent z-10">
          <div>
            <p className="text-white font-semibold text-sm">
              {activeCall.conversationName ||
                `${remoteParticipant?.firstName ?? ""} ${remoteParticipant?.lastName ?? ""}`.trim()}
            </p>
            <p className="text-white/60 text-xs flex items-center gap-1.5 mt-0.5">
              {status === "active" && (
                <span className="w-2 h-2 rounded-full bg-green-400 inline-block animate-pulse" />
              )}
              {status === "active" ? formatCallDuration(callDurationSeconds) : "Connecting…"}
            </p>
          </div>
          <button
            onClick={onMinimize}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 transition"
          >
            <Minimize2 size={18} className="text-white" />
          </button>
        </div>

        {/* ── PiP: Self-view corner (always visible, tap to swap) ─────────── */}
        {!isRinging && (
          <div
            className="absolute w-28 h-40 rounded-2xl overflow-hidden ring-2 ring-white/30 cursor-move shadow-2xl z-20 bg-[#0f1929] select-none group"
            style={{ left: pipPosition.x, top: pipPosition.y }}
            onMouseDown={handleMouseDown}
            onTouchStart={handleTouchStart}
            onClick={handlePipClick}
          >
            {/* PiP video element */}
            <video
              ref={pipVideoRef}
              autoPlay
              playsInline
              // Local in PiP → always muted (prevent echo). Remote in PiP → follow speaker.
              muted={!isSwapped ? true : !isSpeakerOn}
              className={`w-full h-full object-cover ${pipHasVideo ? "block" : "hidden"}`}
            />

            {/* PiP avatar fallback */}
            {!pipHasVideo && (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1a2744] to-[#0f1929]">
                <div className="w-12 h-12 rounded-full overflow-hidden mb-1.5">
                  {isSwapped && remoteParticipant?.avatar ? (
                    <img src={remoteParticipant.avatar} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className={`w-full h-full bg-gradient-to-br ${isSwapped ? "from-blue-500 to-purple-600" : "from-emerald-500 to-teal-600"} flex items-center justify-center text-white text-xl font-bold`}>
                      {isSwapped ? (remoteParticipant?.firstName?.charAt(0)?.toUpperCase() || "?") : "Y"}
                    </div>
                  )}
                </div>
                <span className="text-white/60 text-[10px] font-medium">{pipLabel}</span>
              </div>
            )}

            {/* PiP status icons */}
            <div className="absolute bottom-1 left-0 right-0 flex items-center justify-between px-1.5">
              <span className="text-[9px] text-white/60 bg-black/50 px-1 py-0.5 rounded font-medium">
                {pipLabel}
              </span>
              {!isSwapped && isMuted && (
                <div className="w-4 h-4 rounded-full bg-red-500/90 flex items-center justify-center">
                  <MicOff size={9} className="text-white" />
                </div>
              )}
              {isSwapped && remoteParticipant?.muted && (
                <div className="w-4 h-4 rounded-full bg-red-500/90 flex items-center justify-center">
                  <MicOff size={9} className="text-white" />
                </div>
              )}
              {isSwapped && !remoteParticipant?.muted && remoteParticipant?.speaking && (
                <div className="w-4 h-4 rounded-full bg-green-500/90 flex items-center justify-center animate-pulse">
                  <Mic size={9} className="text-white" />
                </div>
              )}
            </div>

            {/* Swap hint on hover */}
            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40">
              <span className="text-white text-[10px] font-semibold bg-black/60 px-2 py-0.5 rounded-full text-center leading-tight">
                Tap to<br />swap
              </span>
            </div>
          </div>
        )}

        {/* ── Floating reactions ──────────────────────────────────────────── */}
        <div className="absolute left-1/2 -translate-x-1/2 bottom-28 flex flex-col-reverse items-center gap-2 pointer-events-none z-10">
          {reactions.map((r) => (
            <div key={r.id} className="text-3xl animate-float-up">{r.emoji}</div>
          ))}
        </div>
      </div>

      {/* ── Call Controls ───────────────────────────────────────────────────── */}
      <div className="flex items-center justify-center px-4 py-5 bg-[#040810] flex-shrink-0">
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
          0% { transform: translateY(0); opacity: 1; }
          100% { transform: translateY(-60px); opacity: 0; }
        }
        .animate-float-up { animation: float-up 3s ease-out forwards; }
      `}</style>
    </div>
  );
}
