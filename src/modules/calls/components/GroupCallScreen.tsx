"use client";
// src/modules/calls/components/GroupCallScreen.tsx
import React, { useEffect, useRef, useState } from "react";
import { useCallStore } from "@/store/callStore";
import CallControls from "./CallControls";
import ParticipantTile from "./ParticipantTile";
import { formatCallDuration } from "../utils/webrtc.utils";
import {
  Users,
  LayoutGrid,
  Maximize2,
  X,
  Mic,
  MicOff,
  Video,
  VideoOff,
  UserPlus,
  UserX,
  WifiOff,
  Monitor,
} from "lucide-react";
import { StaffSelectorModal } from "@/pages/chatForum/components/StaffSelectorModal";

interface GroupCallScreenProps {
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
  currentUserId: number;
  onAddParticipant?: (userId: number) => void;
  onKickParticipant?: (userId: number) => void;
}

type ViewMode = "grid" | "speaker";

export default function GroupCallScreen({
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
  currentUserId,
  onAddParticipant,
  onKickParticipant,
}: GroupCallScreenProps) {
  const activeCall = useCallStore((s) => s.activeCall);
  const status = useCallStore((s) => s.status);
  const localStream = useCallStore((s) => s.localStream);
  const callDurationSeconds = useCallStore((s) => s.callDurationSeconds);
  const participants = useCallStore((s) => s.participants);
  const reactions = useCallStore((s) => s.reactions);
  const isMuted = useCallStore((s) => s.isMuted);
  const isVideoEnabled = useCallStore((s) => s.isVideoEnabled);
  const isScreenSharing = useCallStore((s) => s.isScreenSharing);
  const screenStream = useCallStore((s) => s.screenStream);
  const localPoorConnection = useCallStore((s) => s.localPoorConnection);

  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [showParticipants, setShowParticipants] = useState(false);
  const [isAddParticipantModalOpen, setIsAddParticipantModalOpen] = useState(false);
  const [activeSpeakerId, setActiveSpeakerId] = useState<number | null>(null);

  // ── Auto-detect active speaker ───────────────────────────────────────────
  // Priority: screen sharing > speaking > previous speaker
  useEffect(() => {
    const remoteParticipants = Object.values(participants).filter(
      (p) => p.userId !== currentUserId,
    );

    // If someone is screen sharing → pin them as active speaker
    const screenSharer = remoteParticipants.find((p) => p.screenSharing);
    if (screenSharer) {
      setActiveSpeakerId(screenSharer.userId);
      return;
    }

    // If I am screen sharing → pin myself as active speaker
    if (isScreenSharing) {
      setActiveSpeakerId(currentUserId);
      return;
    }

    // Otherwise use the loudest speaking participant
    const speaking = remoteParticipants.filter((p) => p.speaking);
    if (speaking.length > 0) {
      setActiveSpeakerId(speaking[0].userId);
    }
  }, [participants, currentUserId, isScreenSharing]);

  if (!activeCall || (status !== "active" && status !== "initiating" && status !== "ringing_outgoing")) return null;

  const isRinging = status === "initiating" || status === "ringing_outgoing";

  const remoteParticipants = Object.values(participants).filter(
    (p) => p.userId !== currentUserId,
  );

  // Build local participant entry (always include ourselves)
  const localParticipantEntry = {
    userId: currentUserId,
    firstName: "You",
    lastName: "",
    muted: isMuted,
    videoEnabled: isVideoEnabled,
    speaking: false,
    handRaised: false,
    screenSharing: isScreenSharing,
    hasPoorConnection: localPoorConnection,
    // Use screen stream if sharing, otherwise camera stream
    stream: (isScreenSharing && screenStream) ? screenStream : (localStream || undefined),
  };

  const allParticipants = [localParticipantEntry, ...remoteParticipants];

  // Determine speaker for the speaker view
  const speakerParticipant = activeSpeakerId === currentUserId
    ? localParticipantEntry
    : (activeSpeakerId ? participants[activeSpeakerId] : remoteParticipants[0]);

  // Detect any screen sharer for the banner
  const activeScreenSharer = Object.values(participants).find(
    (p) => p.screenSharing && p.userId !== currentUserId,
  );

  return (
    <div className="fixed inset-0 z-[9998] bg-[#040810] flex flex-col">

      {/* ── Top bar ──────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between px-4 py-3 bg-[#040810] border-b border-white/5 flex-shrink-0">
        <div>
          <p className="text-white font-semibold text-sm">
            {activeCall.conversationName || "Group Call"}
          </p>
          <p className="text-white/50 text-xs flex items-center gap-1.5">
            {status === "active" && (
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 inline-block animate-pulse" />
            )}
            {status === "active"
              ? `${formatCallDuration(callDurationSeconds)} · ${allParticipants.length} participants`
              : "Connecting…"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Add participant (initiator only) */}
          {activeCall.initiatorId === currentUserId && onAddParticipant && (
            <button
              onClick={() => setIsAddParticipantModalOpen(true)}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors text-white"
              title="Add Participant"
            >
              <UserPlus size={20} />
            </button>
          )}

          {/* Toggle view mode */}
          <button
            onClick={() => setViewMode(viewMode === "grid" ? "speaker" : "grid")}
            className={`p-2 rounded-full transition-colors text-white ${viewMode === "speaker" ? "bg-blue-500/30" : "bg-white/10 hover:bg-white/20"}`}
            title={viewMode === "grid" ? "Switch to Speaker View" : "Switch to Grid View"}
          >
            <LayoutGrid size={20} />
          </button>

          {/* Participants sidebar toggle */}
          <button
            onClick={() => setShowParticipants((prev) => !prev)}
            className={`relative p-2 rounded-full transition-colors text-white ${showParticipants ? "bg-blue-500/30" : "bg-white/10 hover:bg-white/20"}`}
            title="Participants"
          >
            <Users size={20} />
            <span className="absolute -top-1 -right-1 bg-blue-500 text-[10px] w-4 h-4 rounded-full flex items-center justify-center font-bold">
              {allParticipants.length}
            </span>
          </button>

          {/* Minimize */}
          <button
            onClick={onMinimize}
            className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors text-white"
            title="Minimize"
          >
            <Maximize2 size={20} />
          </button>
        </div>
      </div>

      {/* ── Screen sharing notification banner ───────────────────────────── */}
      {activeScreenSharer && (
        <div className="flex items-center gap-2 px-4 py-2 bg-blue-600/30 border-b border-blue-500/30 flex-shrink-0">
          <Monitor size={14} className="text-blue-400" />
          <span className="text-blue-300 text-xs font-medium">
            {`${activeScreenSharer.firstName} ${activeScreenSharer.lastName}`.trim()} is sharing their screen
          </span>
          {viewMode !== "speaker" && (
            <button
              onClick={() => setViewMode("speaker")}
              className="ml-auto text-blue-400 text-xs underline hover:text-blue-300"
            >
              Focus view
            </button>
          )}
        </div>
      )}
      {isScreenSharing && (
        <div className="flex items-center gap-2 px-4 py-2 bg-blue-600/20 border-b border-blue-500/20 flex-shrink-0">
          <Monitor size={14} className="text-blue-400 animate-pulse" />
          <span className="text-blue-300 text-xs font-medium">You are sharing your screen</span>
          <button
            onClick={() => onToggleScreenShare(false)}
            className="ml-auto text-red-400 text-xs font-medium hover:text-red-300"
          >
            Stop sharing
          </button>
        </div>
      )}

      {/* ── Main content ──────────────────────────────────────────────────── */}
      {isRinging ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-gradient-to-br from-[#0f1929] to-[#040810]">
          <div className="relative mb-8">
            <div className="absolute inset-[-28px] rounded-full border border-white/10 animate-pulse" />
            <div className="absolute inset-[-56px] rounded-full border border-white/5 animate-pulse" style={{ animationDelay: "0.6s" }} />
            <div className="w-32 h-32 rounded-full overflow-hidden bg-gray-800 ring-4 ring-white/20 flex items-center justify-center">
              {activeCall.conversationAvatar ? (
                <img src={activeCall.conversationAvatar} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-5xl font-bold text-white/40">
                  {activeCall.conversationName?.charAt(0).toUpperCase() || <Users size={48} />}
                </span>
              )}
            </div>
          </div>
          <h2 className="text-2xl font-semibold text-white mb-2">
            {activeCall.conversationName || "Group Call"}
          </h2>
          <p className="text-gray-400 animate-pulse text-sm">
            {status === "initiating" ? "Connecting…" : "Calling…"}
          </p>
        </div>
      ) : (
        <div className="flex-1 flex relative overflow-hidden">
          {/* ── Video grid / speaker stage ─────────────────────────────── */}
          <div className="flex-1 relative p-2 overflow-hidden flex flex-col">

            {/* Poor connection toast */}
            {localPoorConnection && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 bg-orange-500/90 text-white px-4 py-2 rounded-full flex items-center gap-2 shadow-lg animate-pulse">
                <WifiOff size={14} />
                <span className="text-xs font-medium">Poor network connection</span>
              </div>
            )}

            {viewMode === "grid" ? (
              /* ── Grid view — WhatsApp-style responsive grid ──────────── */
              <div
                className={`grid gap-2 h-full ${
                  allParticipants.length === 1
                    ? "grid-cols-1"
                    : allParticipants.length === 2
                    ? "grid-cols-2"
                    : allParticipants.length <= 4
                    ? "grid-cols-2 grid-rows-2"
                    : allParticipants.length <= 6
                    ? "grid-cols-3 grid-rows-2"
                    : "grid-cols-3 grid-rows-3"
                }`}
              >
                {allParticipants.map((p) => (
                  <ParticipantTile
                    key={p.userId}
                    participant={p as any}
                    isLocal={p.userId === currentUserId}
                  />
                ))}
              </div>
            ) : (
              /* ── Speaker view — active speaker fills stage ───────────── */
              <div className="flex flex-col gap-2 h-full">
                {/* Main speaker tile — fills most of the screen */}
                <div className="flex-1 min-h-0">
                  {speakerParticipant ? (
                    <ParticipantTile
                      participant={speakerParticipant as any}
                      isLocal={speakerParticipant.userId === currentUserId}
                      isSpeaker
                      className="h-full w-full"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-white/30 text-sm">
                      Waiting for others…
                    </div>
                  )}
                </div>

                {/* Horizontal strip of other participants */}
                {allParticipants.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto pb-1 flex-shrink-0 h-28">
                    {allParticipants
                      .filter((p) => p.userId !== speakerParticipant?.userId)
                      .map((p) => (
                        <div key={p.userId} className="w-24 flex-shrink-0 h-full">
                          <ParticipantTile
                            participant={p as any}
                            isLocal={p.userId === currentUserId}
                            className="h-full cursor-pointer"
                          />
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Participants panel (slide-in sidebar) ─────────────────── */}
          {showParticipants && (
            <div className="w-64 bg-[#0f1116] border-l border-white/10 overflow-y-auto flex flex-col flex-shrink-0">
              <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
                <h3 className="text-white font-semibold text-sm flex items-center gap-2">
                  <Users size={15} />
                  Participants ({allParticipants.length})
                </h3>
                <button
                  onClick={() => setShowParticipants(false)}
                  className="text-white/40 hover:text-white transition-colors"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
                {allParticipants.map((p) => (
                  <div
                    key={p.userId}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/5 transition cursor-default"
                  >
                    {/* Avatar */}
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center text-white text-xs font-bold flex-shrink-0">
                      {(p.firstName || "?").slice(0, 1).toUpperCase()}
                    </div>

                    {/* Name + status text */}
                    <div className="flex-1 min-w-0">
                      <p className="text-white text-xs font-medium truncate">
                        {p.userId === currentUserId ? "You" : `${p.firstName} ${p.lastName}`.trim()}
                      </p>
                      {(p as any).screenSharing && (
                        <p className="text-blue-400 text-[10px] flex items-center gap-1">
                          <Monitor size={9} />
                          {p.userId === currentUserId ? "Sharing screen" : "Presenting screen"}
                        </p>
                      )}
                      {!(p as any).screenSharing && (p as any).speaking && (
                        <p className="text-green-400 text-[10px]">Speaking…</p>
                      )}
                      {(p as any).handRaised && (
                        <p className="text-yellow-400 text-[10px]">✋ Hand raised</p>
                      )}
                    </div>

                    {/* Status icons */}
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {p.muted ? (
                        <MicOff size={13} className="text-red-400" />
                      ) : (
                        <Mic size={13} className="text-green-400" />
                      )}
                      {p.videoEnabled || (p as any).screenSharing ? (
                        <Video size={13} className="text-blue-400" />
                      ) : (
                        <VideoOff size={13} className="text-gray-500" />
                      )}
                      {/* Kick button: initiator only, not for self */}
                      {activeCall.initiatorId === currentUserId &&
                        p.userId !== currentUserId &&
                        onKickParticipant && (
                          <button
                            onClick={() => onKickParticipant(p.userId)}
                            className="ml-1 p-0.5 rounded hover:bg-red-500/20 text-red-400 transition"
                            title="Remove from call"
                          >
                            <UserX size={12} />
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Floating reactions ───────────────────────────────────────────── */}
      <div className="absolute left-1/2 -translate-x-1/2 bottom-28 flex flex-col-reverse items-center gap-2 pointer-events-none z-10">
        {reactions.map((r) => (
          <div key={r.id} className="text-3xl animate-float-up">
            {r.emoji}
          </div>
        ))}
      </div>

      {/* ── Call Controls ────────────────────────────────────────────────── */}
      <div className="flex items-center justify-center px-4 py-4 bg-[#040810] border-t border-white/5 flex-shrink-0">
        <CallControls
          onEnd={onEnd}
          onToggleMute={onToggleMute}
          onToggleVideo={onToggleVideo}
          onToggleScreenShare={onToggleScreenShare}
          onRaiseHand={onRaiseHand}
          onSendReaction={onSendReaction}
          onFlipCamera={onFlipCamera}
          onToggleSpeaker={onToggleSpeaker}
          onToggleParticipants={() => setShowParticipants((p) => !p)}
          onToggleMinimize={onToggleMinimize}
          showParticipants={showParticipants}
          isGroup
        />
      </div>

      {/* Add participant modal */}
      <StaffSelectorModal
        currentUserId={currentUserId}
        isOpen={isAddParticipantModalOpen}
        onClose={() => setIsAddParticipantModalOpen(false)}
        onSelectStaff={(staffId) => {
          onAddParticipant?.(staffId);
          setIsAddParticipantModalOpen(false);
        }}
      />

      <style jsx>{`
        @keyframes float-up {
          0% { transform: translateY(0); opacity: 1; }
          100% { transform: translateY(-80px); opacity: 0; }
        }
        .animate-float-up { animation: float-up 3s ease-out forwards; }
      `}</style>
    </div>
  );
}
