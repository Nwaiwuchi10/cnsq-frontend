"use client";
// src/modules/calls/components/ParticipantTile.tsx
import React, { useEffect, useRef } from "react";
import { MicOff, Hand, Monitor, WifiOff, Mic } from "lucide-react";
import { useCallStore } from "@/store/callStore";
import type { CallParticipant } from "@/store/callStore";

interface ParticipantTileProps {
  participant: CallParticipant;
  isLocal?: boolean;
  isSpeaker?: boolean; // largest tile in speaker view
  className?: string;
}

export default function ParticipantTile({
  participant,
  isLocal,
  isSpeaker,
  className = "",
}: ParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const isSpeakerOn = useCallStore((s) => s.isSpeakerOn);

  const {
    stream,
    videoEnabled,
    muted,
    speaking,
    handRaised,
    screenSharing,
    firstName,
    lastName,
    avatar,
    hasPoorConnection,
  } = participant;

  // ── Attach stream to video element ──────────────────────────────────────
  useEffect(() => {
    if (!videoRef.current) return;
    if (videoRef.current.srcObject !== (stream || null)) {
      videoRef.current.srcObject = stream || null;
      if (stream) {
        videoRef.current.play().catch(() => {});
      }
    }
  }, [stream]);

  // ── Speaker toggle: reactively update muted attribute ──────────────────
  // Local tile is always muted (prevent echo). Remote follows isSpeakerOn.
  useEffect(() => {
    if (!videoRef.current) return;
    videoRef.current.muted = isLocal ? true : !isSpeakerOn;
  }, [isSpeakerOn, isLocal]);

  const name = `${firstName || ""} ${lastName || ""}`.trim() || (isLocal ? "You" : `User ${participant.userId}`);

  // ── Show video when: camera is on OR screen is being shared ──────────────
  // BUG FIX: previously only checked videoEnabled; screen share with camera off
  // would never show the video element even though the track was being sent.
  const showVideo = (videoEnabled || screenSharing) && !!stream;

  return (
    <div
      className={`relative rounded-2xl overflow-hidden bg-[#0f1116] border-2 transition-all duration-300 ${
        speaking
          ? "border-green-400 shadow-lg shadow-green-400/20"
          : screenSharing
          ? "border-blue-400 shadow-lg shadow-blue-400/20"
          : "border-white/10"
      } ${isSpeaker ? "col-span-2 row-span-2" : ""} ${className}`}
    >
      {/* Video/Audio feed — always mounted so audio plays even without video */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        // Local: always muted (prevent echo). Remote: follow speaker setting.
        muted={isLocal || !isSpeakerOn}
        className={`w-full h-full object-cover ${showVideo ? "block" : "hidden"}`}
      />

      {/* ── No video — show avatar ───────────────────────────────────────── */}
      {!showVideo && (
        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#0f1116] to-[#1a1f2e]">
          <div className="relative flex flex-col items-center gap-2">
            {/* Pulse ring when speaking (audio-only) */}
            {speaking && (
              <>
                <div className="absolute inset-[-8px] rounded-full border-2 border-green-400 animate-ping opacity-40" />
                <div className="absolute inset-[-16px] rounded-full border border-green-400/20 animate-pulse" />
              </>
            )}
            <div className="w-16 h-16 rounded-full overflow-hidden shadow-lg">
              {avatar ? (
                <img src={avatar} alt={name} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white text-2xl font-bold">
                  {firstName?.slice(0, 1)?.toUpperCase() || "?"}
                </div>
              )}
            </div>
            {/* Speaking waveform bars */}
            {speaking && (
              <div className="flex items-center gap-0.5">
                {[1, 2, 3, 2, 1].map((h, i) => (
                  <div
                    key={i}
                    className="w-0.5 bg-green-400 rounded-full animate-bounce"
                    style={{ height: `${h * 4 + 4}px`, animationDelay: `${i * 80}ms` }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Screen share indicator badge ─────────────────────────────────── */}
      {screenSharing && (
        <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/80 backdrop-blur-sm text-white text-xs font-semibold shadow-md">
          <Monitor size={11} />
          {isLocal ? "Sharing" : "Presenting"}
        </div>
      )}

      {/* ── Bottom bar: name + status indicators ─────────────────────────── */}
      <div className="absolute bottom-0 left-0 right-0 flex items-center justify-between px-2 py-1.5 bg-gradient-to-t from-black/80 to-transparent">
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Speaking waveform (compact for video tiles) */}
          {speaking && showVideo && (
            <div className="flex items-end gap-0.5 flex-shrink-0">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="w-0.5 bg-green-400 rounded-full animate-bounce"
                  style={{ height: `${i * 3 + 3}px`, animationDelay: `${i * 100}ms` }}
                />
              ))}
            </div>
          )}
          <span className="text-white text-xs font-medium truncate max-w-[100px]">
            {isLocal ? "You" : name}
          </span>
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {/* Muted indicator */}
          {muted && (
            <div className="w-5 h-5 rounded-full bg-red-500/90 flex items-center justify-center shadow-sm">
              <MicOff size={11} className="text-white" />
            </div>
          )}
          {/* Speaking indicator (icon, shows when not muted and speaking) */}
          {!muted && speaking && (
            <div className="w-5 h-5 rounded-full bg-green-500/90 flex items-center justify-center animate-pulse shadow-sm">
              <Mic size={11} className="text-white" />
            </div>
          )}
          {/* Hand raised */}
          {handRaised && (
            <div className="bg-yellow-500 rounded-full p-1">
              <Hand size={12} className="text-white" />
            </div>
          )}
          {/* Poor connection */}
          {hasPoorConnection && (
            <div className="bg-orange-500 rounded-full p-1 animate-pulse" title="Poor network">
              <WifiOff size={12} className="text-white" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
