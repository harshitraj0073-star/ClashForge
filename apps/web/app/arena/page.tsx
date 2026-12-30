"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Camera,
  Check,
  Copy,
  Eye,
  Flame,
  Home,
  MessageSquare,
  RotateCcw,
  Settings,
  Shield,
  Swords,
  Wifi,
} from "lucide-react";
import {
  AiPracticeBot,
  FIXED_DT_MS,
  WEAPON_LIST,
  applyWeaponSwap,
  createFighter,
  createMatchState,
  createNeutralInput,
  getCharacterClass,
  getWeaponDefinition,
  isValidRoomCode,
  normalizeRoomCode,
  resetForNextRound,
  startMatch,
  stepMatch,
} from "@clashforge/shared";
import type {
  CharacterClassId,
  CombatEvent,
  Difficulty,
  EmoteId,
  FighterState,
  MatchPhase,
  MatchState,
  PlayerSlot,
  RoomStateSnapshot,
  WeaponId,
} from "@clashforge/shared";
import { DuelScene } from "@/components/DuelScene";
import type { ArenaId } from "@/game/scene/arenaRegistry";
import { MuteButton } from "@/components/hud/MuteButton";
import { PerfBadge } from "@/components/hud/PerfBadge";
import { QUICK_EMOTES, QuickEmoteBar } from "@/components/hud/QuickEmoteBar";
import { ReconnectBanner } from "@/components/hud/ReconnectBanner";
import type { ReconnectState } from "@/components/hud/ReconnectBanner";
import { SettingsDrawer } from "@/components/hud/SettingsDrawer";
import { TrainingPanel } from "@/components/hud/TrainingPanel";
import type { TrainingDummyMode } from "@/components/hud/TrainingPanel";
import { combatAudio } from "@/game/audio/combatAudio";
import { InputManager } from "@/game/input/inputManager";
import {
  ClashforgeWsClient,
  sampleInterpolatedFighter,
} from "@/game/network/wsClient";
import type { CameraMode } from "@/game/scene/DuelCamera";
import type { CombatVfxEvent } from "@/game/scene/types";
import {
  formatKeyCode,
  getSettingsSnapshot,
  matchesKeybind,
  resolveSlotColor,
  updateAudioSettings,
  useClashforgeSettings,
} from "@/lib/settingsStore";

interface Callout {
  id: number;
  label: string;
  colorClass: string;
}

interface HudSnapshot {
  phase: MatchPhase;
  roundNumber: number;
  timerSec: number;
  p0Hp: number;
  p0MaxHp: number;
  p0Stamina: number;
  p0MaxStamina: number;
  p0Weapon: WeaponId;
  p0ClassId: CharacterClassId;
  p0SkillCdMs: number;
  p0Rounds: number;
  p1Hp: number;
  p1MaxHp: number;
  p1Stamina: number;
  p1MaxStamina: number;
  p1Weapon: WeaponId;
  p1ClassId: CharacterClassId;
  p1SkillCdMs: number;
  p1Rounds: number;
  lastRoundWinnerId: string | null;
  lastRoundReason: string | null;
  matchWinnerId: string | null;
}

function initialHud(): HudSnapshot {
  return {
    phase: "LOBBY",
    roundNumber: 1,
    timerSec: 75,
    p0Hp: 220,
    p0MaxHp: 220,
    p0Stamina: 110,
    p0MaxStamina: 110,
    p0Weapon: "sword_shield",
    p0ClassId: "vanguard",
    p0SkillCdMs: 0,
    p0Rounds: 0,
    p1Hp: 220,
    p1MaxHp: 220,
    p1Stamina: 110,
    p1MaxStamina: 110,
    p1Weapon: "great_sword",
    p1ClassId: "vanguard",
    p1SkillCdMs: 0,
    p1Rounds: 0,
    lastRoundWinnerId: null,
    lastRoundReason: null,
    matchWinnerId: null,
  };
}

function ArenaContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const settings = useClashforgeSettings();
  const modeParam = searchParams.get("mode");
  const roomParam = searchParams.get("room");
  const watchParam = searchParams.get("watch") === "1";
  const diffParam = (searchParams.get("difficulty") as Difficulty) || "medium";
  const isTrainingMode = modeParam === "training";
  const isBotMode = modeParam === "bot" || isTrainingMode || (!roomParam && modeParam !== "create");
  const difficulty: Difficulty =
    diffParam === "easy" || diffParam === "hard" ? diffParam : "medium";

  const classParam = searchParams.get("class");
  const initialClassId: CharacterClassId =
    classParam === "duelist" || classParam === "vanguard" || classParam === "juggernaut"
      ? classParam
      : settings.locker.defaultClass;
  const arenaParam = searchParams.get("arena");
  const [arenaId, setArenaId] = useState<ArenaId>(
    arenaParam === "frostfall_citadel" || arenaParam === "infernal_forge"
      ? arenaParam
      : "colosseum",
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const inputMgrRef = useRef<InputManager | null>(null);

  // Refs updated every frame without triggering React re-renders
  const f0Ref = useRef<FighterState>(createFighter("human", 0, "sword_shield", 0, initialClassId));
  const f1Ref = useRef<FighterState>(createFighter("bot", 1, "great_sword", 0, "vanguard"));
  const hitStopRef = useRef<number>(0);
  const shakeRef = useRef<number>(0);
  const vfxEventsRef = useRef<CombatVfxEvent[]>([]);
  const vfxSeqRef = useRef<number>(0);
  const prevPhaseRef = useRef<MatchPhase>("LOBBY");
  const prevCountdownSecRef = useRef<number>(-1);

  // Local bot simulation state
  const localMatchRef = useRef<MatchState>(
    startMatch(createMatchState("human", "sword_shield", "bot", "great_sword", initialClassId, "vanguard")),
  );
  const prevLocalMatchRef = useRef<MatchState>(localMatchRef.current);
  const localAccumRef = useRef<number>(0);
  const botRef = useRef<AiPracticeBot>(new AiPracticeBot(difficulty));
  const onlineSendAccumRef = useRef<number>(0);

  // Online client refs
  const wsClientRef = useRef<ClashforgeWsClient | null>(null);
  const mySlotRef = useRef<PlayerSlot>(0);
  const myPlayerIdRef = useRef<string>("human");

  // Discrete React UI state
  const [hud, setHud] = useState<HudSnapshot>(initialHud);
  const [roomCode, setRoomCode] = useState<string>(
    roomParam ? normalizeRoomCode(roomParam) : "",
  );
  const [roomState, setRoomState] = useState<RoomStateSnapshot | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string>("human");
  const [mySlot, setMySlot] = useState<PlayerSlot>(0);
  const [selectedWeapon, setSelectedWeapon] = useState<WeaponId>(
    () => getSettingsSnapshot().locker.defaultWeapon,
  );
  const [myReady, setMyReady] = useState(false);
  const [connStatus, setConnStatus] = useState<"connecting" | "connected" | "disconnected">(
    isBotMode ? "connected" : "connecting",
  );
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [opponentOnline, setOpponentOnline] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedSpectate, setCopiedSpectate] = useState(false);
  const [isSpectating, setIsSpectating] = useState<boolean>(watchParam);
  const isSpectatingRef = useRef<boolean>(watchParam);
  const [cameraMode, setCameraMode] = useState<CameraMode>(() =>
    watchParam ? "classic" : getSettingsSnapshot().video.defaultCamera,
  );
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [emoteOpen, setEmoteOpen] = useState(false);
  const settingsOpenRef = useRef(false);
  const emoteOpenRef = useRef(false);
  const [botWeaponMode, setBotWeaponMode] = useState<"match" | WeaponId>("match");
  const botWeaponModeRef = useRef<"match" | WeaponId>("match");
  const [trainingClassId, setTrainingClassId] = useState<CharacterClassId>(initialClassId);
  const trainingClassRef = useRef<CharacterClassId>(initialClassId);
  const selectedWeaponRef = useRef<WeaponId>(selectedWeapon);
  const [showHitDebug, setShowHitDebug] = useState(false);
  const [dummyMode, setDummyMode] = useState<TrainingDummyMode>("parry_drill");
  const dummyModeRef = useRef<TrainingDummyMode>("parry_drill");
  const [autoRefill, setAutoRefill] = useState(true);
  const autoRefillRef = useRef(true);
  const [trainingFeedback, setTrainingFeedback] = useState<string | null>(null);
  const [trainingPlayerAction, setTrainingPlayerAction] = useState<string>("IDLE");
  const [trainingDummyAction, setTrainingDummyAction] = useState<string>("IDLE");
  const trainingPlayerActionRef = useRef<string>("IDLE");
  const trainingDummyActionRef = useRef<string>("IDLE");
  const trainingBotSeqRef = useRef(0);
  const parryDrillTimerRef = useRef(0);
  const lastDamageAtRef = useRef(0);
  const [callout, setCallout] = useState<Callout | null>(null);
  const [opponentEmote, setOpponentEmote] = useState<{
    seq: number;
    slot: PlayerSlot;
    label: string;
  } | null>(null);
  const opponentEmoteSeqRef = useRef(0);
  const opponentEmoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (opponentEmoteTimerRef.current) clearTimeout(opponentEmoteTimerRef.current);
    };
  }, []);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    isSpectatingRef.current = isSpectating;
  }, [isSpectating]);

  useEffect(() => {
    settingsOpenRef.current = settingsOpen;
  }, [settingsOpen]);

  useEffect(() => {
    emoteOpenRef.current = emoteOpen;
  }, [emoteOpen]);

  useEffect(() => {
    botWeaponModeRef.current = botWeaponMode;
  }, [botWeaponMode]);

  useEffect(() => {
    selectedWeaponRef.current = selectedWeapon;
  }, [selectedWeapon]);

  useEffect(() => {
    trainingClassRef.current = trainingClassId;
  }, [trainingClassId]);

  useEffect(() => {
    dummyModeRef.current = dummyMode;
  }, [dummyMode]);

  useEffect(() => {
    autoRefillRef.current = autoRefill;
  }, [autoRefill]);

  useEffect(() => {
    combatAudio.setMix(settings.audio);
  }, [settings.audio]);
  const calloutSeqRef = useRef(0);

  const triggerCombatFeedback = useCallback((event: CombatEvent) => {
    const actor =
      f0Ref.current.id === event.actorId
        ? f0Ref.current
        : f1Ref.current.id === event.actorId
          ? f1Ref.current
          : null;
    const weapon = actor?.weapon ?? "sword_shield";
    const isHeavy = event.attackKind === "heavy";
    const facing = actor?.facing ?? 0;

    if (event.type === "ATTACK_START") {
      combatAudio.playSwing(weapon, isHeavy);
    } else if (event.type === "HIT") {
      combatAudio.playHit(weapon, isHeavy);
    } else if (event.type === "BLOCKED") {
      combatAudio.playBlock();
    } else if (event.type === "PARRY") {
      combatAudio.playParry();
    } else if (event.type === "GUARD_BREAK") {
      combatAudio.playGuardBreak();
    } else if (event.type === "DODGE") {
      combatAudio.playDodge();
    } else if (event.type === "KO") {
      combatAudio.playKo();
    }

    if (
      event.type === "HIT" ||
      event.type === "PARRY" ||
      event.type === "BLOCKED" ||
      event.type === "GUARD_BREAK" ||
      event.type === "DODGE"
    ) {
      vfxSeqRef.current += 1;
      vfxEventsRef.current.push({
        id: vfxSeqRef.current,
        type: event.type,
        weapon,
        x: event.x,
        y: 1.0,
        z: event.z,
        dirX: Math.cos(facing),
        dirZ: Math.sin(facing),
        isHeavy,
        createdAtMs: performance.now(),
      });
      if (vfxEventsRef.current.length > 48) {
        vfxEventsRef.current.shift();
      }
    }

    if (event.type === "PARRY") {
      hitStopRef.current = 0.068;
      shakeRef.current = 0.85;
      setTrainingFeedback("PARRY!");
      calloutSeqRef.current += 1;
      setCallout({
        id: calloutSeqRef.current,
        label: "PARRY!",
        colorClass: "text-cyan-300 drop-shadow-[0_0_16px_rgba(34,211,238,0.8)]",
      });
    } else if (event.type === "GUARD_BREAK") {
      hitStopRef.current = 0.072;
      shakeRef.current = 1.1;
      setTrainingFeedback("GUARD BREAK!");
      calloutSeqRef.current += 1;
      setCallout({
        id: calloutSeqRef.current,
        label: "GUARD BREAK!",
        colorClass: "text-amber-400 drop-shadow-[0_0_18px_rgba(245,158,11,0.85)]",
      });
    } else if (event.type === "HIT") {
      hitStopRef.current = isHeavy ? 0.06 : 0.042;
      shakeRef.current = isHeavy ? 0.72 : 0.38;
      lastDamageAtRef.current = performance.now();
      setTrainingFeedback(isHeavy ? "HEAVY HIT" : "LIGHT HIT");
    } else if (event.type === "BLOCKED") {
      shakeRef.current = 0.22;
      setTrainingFeedback("BLOCKED");
      calloutSeqRef.current += 1;
      setCallout({
        id: calloutSeqRef.current,
        label: "BLOCKED",
        colorClass: "text-slate-200",
      });
    } else if (event.type === "KO") {
      hitStopRef.current = 0.09;
      shakeRef.current = 1.25;
      calloutSeqRef.current += 1;
      setCallout({
        id: calloutSeqRef.current,
        label: "K.O.",
        colorClass: "text-rose-400 drop-shadow-[0_0_22px_rgba(251,113,133,0.9)]",
      });
    }
  }, []);

  const syncHudFromMatch = useCallback((m: MatchState) => {
    const f0 = m.fighters[0];
    const f1 = m.fighters[1];
    const next: HudSnapshot = {
      phase: m.phase,
      roundNumber: m.roundNumber,
      timerSec: Math.ceil(m.phaseTimerMs / 1000),
      p0Hp: Math.round(f0.hp),
      p0MaxHp: f0.maxHp,
      p0Stamina: Math.round(f0.stamina),
      p0MaxStamina: f0.maxStamina,
      p0Weapon: f0.weapon,
      p0ClassId: f0.classId ?? "vanguard",
      p0SkillCdMs: Math.round(f0.skillCooldownMs ?? 0),
      p0Rounds: f0.roundsWon,
      p1Hp: Math.round(f1.hp),
      p1MaxHp: f1.maxHp,
      p1Stamina: Math.round(f1.stamina),
      p1MaxStamina: f1.maxStamina,
      p1Weapon: f1.weapon,
      p1ClassId: f1.classId ?? "vanguard",
      p1SkillCdMs: Math.round(f1.skillCooldownMs ?? 0),
      p1Rounds: f1.roundsWon,
      lastRoundWinnerId: m.lastRoundWinnerId,
      lastRoundReason: m.lastRoundReason,
      matchWinnerId: m.matchWinnerId,
    };
    setHud((prev) =>
      prev.phase === next.phase &&
      prev.roundNumber === next.roundNumber &&
      prev.timerSec === next.timerSec &&
      prev.p0Hp === next.p0Hp &&
      prev.p0MaxHp === next.p0MaxHp &&
      prev.p0Stamina === next.p0Stamina &&
      prev.p0MaxStamina === next.p0MaxStamina &&
      prev.p0Weapon === next.p0Weapon &&
      prev.p0ClassId === next.p0ClassId &&
      prev.p0SkillCdMs === next.p0SkillCdMs &&
      prev.p0Rounds === next.p0Rounds &&
      prev.p1Hp === next.p1Hp &&
      prev.p1MaxHp === next.p1MaxHp &&
      prev.p1Stamina === next.p1Stamina &&
      prev.p1MaxStamina === next.p1MaxStamina &&
      prev.p1Weapon === next.p1Weapon &&
      prev.p1ClassId === next.p1ClassId &&
      prev.p1SkillCdMs === next.p1SkillCdMs &&
      prev.p1Rounds === next.p1Rounds &&
      prev.lastRoundWinnerId === next.lastRoundWinnerId &&
      prev.lastRoundReason === next.lastRoundReason &&
      prev.matchWinnerId === next.matchWinnerId
        ? prev
        : next,
    );
    if (isTrainingMode) {
      if (trainingPlayerActionRef.current !== f0.action) {
        trainingPlayerActionRef.current = f0.action;
        setTrainingPlayerAction(f0.action);
      }
      if (trainingDummyActionRef.current !== f1.action) {
        trainingDummyActionRef.current = f1.action;
        setTrainingDummyAction(f1.action);
      }
    }
  }, [isTrainingMode]);

  const handleTrainingReset = useCallback(() => {
    botRef.current.reset();
    parryDrillTimerRef.current = 0;
    lastDamageAtRef.current = 0;
    const weapon = selectedWeaponRef.current;
    const botWeapon: WeaponId =
      botWeaponModeRef.current === "match" ? weapon : botWeaponModeRef.current;
    const base = startMatch(
      createMatchState("human", weapon, "bot", botWeapon, trainingClassRef.current, "vanguard"),
    );
    const active: MatchState = { ...base, phase: "ACTIVE", phaseTimerMs: 75_000 };
    localMatchRef.current = active;
    prevLocalMatchRef.current = active;
    f0Ref.current = active.fighters[0];
    f1Ref.current = active.fighters[1];
    setTrainingFeedback(null);
    syncHudFromMatch(active);
  }, [syncHudFromMatch]);

  // InputManager & audio unlock lifecycle
  useEffect(() => {
    combatAudio.setMix(getSettingsSnapshot().audio);
    const mgr = new InputManager({
      target: containerRef.current,
      getKeybinds: () => getSettingsSnapshot().keybinds,
      isPaused: () => settingsOpenRef.current || emoteOpenRef.current,
    });
    mgr.attach();
    inputMgrRef.current = mgr;

    const unlockAudio = () => {
      combatAudio.unlock();
    };
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === "Escape" && !emoteOpenRef.current) {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }
      if (settingsOpenRef.current || emoteOpenRef.current) return;
      if (matchesKeybind(e.code, getSettingsSnapshot().keybinds.camera)) {
        setCameraMode((prev) => (prev === "third_person" ? "classic" : "third_person"));
        return;
      }
      if (e.code === "KeyH") {
        setShowHitDebug((prev) => !prev);
        return;
      }
      if (e.code === "KeyR" && isTrainingMode) {
        e.preventDefault();
        handleTrainingReset();
      }
    };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    window.addEventListener("keydown", onGlobalKey);

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      window.removeEventListener("keydown", onGlobalKey);
      mgr.dispose();
      inputMgrRef.current = null;
    };
  }, [isTrainingMode, handleTrainingReset]);

  // Countdown tick & GO audio cues
  useEffect(() => {
    if (hud.phase === "COUNTDOWN") {
      const sec = Math.max(1, hud.timerSec);
      if (sec !== prevCountdownSecRef.current) {
        prevCountdownSecRef.current = sec;
        combatAudio.playCountdownTick(sec);
      }
    } else {
      if (prevPhaseRef.current === "COUNTDOWN" && hud.phase === "ACTIVE") {
        combatAudio.playCountdownTick("GO");
      }
      prevCountdownSecRef.current = -1;
    }
    prevPhaseRef.current = hud.phase;
  }, [hud.phase, hud.timerSec]);

  // Bot mode initialization
  useEffect(() => {
    if (!isBotMode) return;
    botRef.current = new AiPracticeBot(difficulty);
    const chosenWeapon = getSettingsSnapshot().locker.defaultWeapon;
    setSelectedWeapon(chosenWeapon);
    const chosenClass =
      classParam === "duelist" || classParam === "vanguard" || classParam === "juggernaut"
        ? classParam
        : getSettingsSnapshot().locker.defaultClass;
    const botWeapon: WeaponId = chosenWeapon === "great_sword" ? "sword_shield" : "great_sword";
    const started = startMatch(createMatchState("human", chosenWeapon, "bot", botWeapon, chosenClass, "vanguard"));
    const fresh: MatchState = isTrainingMode
      ? { ...started, phase: "ACTIVE", phaseTimerMs: 75_000 }
      : started;
    setTrainingClassId(chosenClass);
    trainingClassRef.current = chosenClass;
    localMatchRef.current = fresh;
    prevLocalMatchRef.current = fresh;
    f0Ref.current = fresh.fighters[0];
    f1Ref.current = fresh.fighters[1];
    mySlotRef.current = 0;
    myPlayerIdRef.current = "human";
    setMySlot(0);
    setMyPlayerId("human");
    setConnStatus("connected");
    syncHudFromMatch(fresh);
    // Intentionally start fresh only when mode/difficulty changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBotMode, difficulty]);

  // Online mode WebSocket lifecycle
  useEffect(() => {
    if (isBotMode) return;

    const client = new ClashforgeWsClient({
      onStatus: (s) => setConnStatus(s),
      onRoomCreated: (msg) => {
        setRoomCode(msg.roomCode);
        setRoomState(msg.room);
        setMyPlayerId(msg.playerId);
        setMySlot(msg.slot);
        myPlayerIdRef.current = msg.playerId;
        mySlotRef.current = msg.slot;
        setErrorMsg(null);
        router.replace(`/arena?room=${msg.roomCode}`);
      },
      onRoomJoined: (msg) => {
        setRoomCode(msg.roomCode);
        setRoomState(msg.room);
        setMyPlayerId(msg.playerId);
        setMySlot(msg.slot);
        myPlayerIdRef.current = msg.playerId;
        mySlotRef.current = msg.slot;
        setErrorMsg(null);
        setErrorCode(null);
      },
      onSpectatorJoined: (msg) => {
        setRoomCode(msg.roomCode);
        setRoomState(msg.room);
        setIsSpectating(true);
        isSpectatingRef.current = true;
        setCameraMode("classic");
        setErrorMsg(null);
        setErrorCode(null);
      },
      onRoomState: (room) => {
        setRoomState(room);
        const me = room.players.find((p) => p.id === myPlayerIdRef.current);
        if (me) {
          setMyReady(me.ready);
          setSelectedWeapon(me.weapon);
        }
      },
      onSnapshot: (snap) => {
        if (isSpectatingRef.current) {
          f0Ref.current =
            sampleInterpolatedFighter(client.snapshotBuffer, 0, 70) ?? snap.fighters[0];
          f1Ref.current =
            sampleInterpolatedFighter(client.snapshotBuffer, 1, 70) ?? snap.fighters[1];
        } else {
          const myIdx = mySlotRef.current;
          const otherIdx: PlayerSlot = myIdx === 0 ? 1 : 0;
          const predicted = client.getLocalPredictedPose();
          const localAuth = snap.fighters[myIdx];
          const localMerged: FighterState = predicted
            ? { ...localAuth, x: predicted.x, z: predicted.z, facing: predicted.facing }
            : localAuth;
          if (myIdx === 0) {
            f0Ref.current = localMerged;
          } else {
            f1Ref.current = localMerged;
          }
          const interpOther = sampleInterpolatedFighter(client.snapshotBuffer, otherIdx, 70);
          if (interpOther) {
            if (otherIdx === 0) f0Ref.current = interpOther;
            else f1Ref.current = interpOther;
          } else {
            if (otherIdx === 0) f0Ref.current = snap.fighters[0];
            else f1Ref.current = snap.fighters[1];
          }
        }

        const mLike: MatchState = {
          phase: snap.phase,
          tick: snap.tick,
          roundNumber: snap.roundNumber,
          phaseTimerMs: snap.phaseTimerMs,
          fighters: snap.fighters,
          lastRoundWinnerId: snap.lastRoundWinnerId,
          lastRoundReason: snap.lastRoundReason,
          matchWinnerId: snap.matchWinnerId,
          nextEventId: 0,
          betweenRoundReady: snap.betweenRoundReady,
        };
        syncHudFromMatch(mLike);
      },
      onCombatEvent: (msg) => {
        triggerCombatFeedback(msg.event);
      },
      onRoundStart: () => {
        setMyReady(false);
      },
      onRoundEnd: () => {
        setMyReady(false);
      },
      onMatchEnd: () => {
        setMyReady(false);
      },
      onLatency: (ms) => setLatencyMs(ms),
      onError: (code, message) => {
        setErrorCode(code);
        setErrorMsg(message);
      },
      onOpponentConnection: (connected) => setOpponentOnline(connected),
      onEmote: (msg) => {
        if (msg.senderId === myPlayerIdRef.current) return;
        const found = QUICK_EMOTES.find((e) => e.id === msg.emoteId);
        if (!found) return;
        opponentEmoteSeqRef.current += 1;
        setOpponentEmote({
          seq: opponentEmoteSeqRef.current,
          slot: msg.slot,
          label: found.label,
        });
        if (opponentEmoteTimerRef.current) clearTimeout(opponentEmoteTimerRef.current);
        opponentEmoteTimerRef.current = setTimeout(() => {
          setOpponentEmote(null);
        }, 2500);
      },
    });

    wsClientRef.current = client;
    client.connect(() => {
      const preferredWeapon = getSettingsSnapshot().locker.defaultWeapon;
      if (modeParam === "create" && !roomParam) {
        client.createRoom(preferredWeapon, initialClassId);
      } else if (roomParam) {
        const normalized = normalizeRoomCode(roomParam);
        if (isValidRoomCode(normalized)) {
          if (watchParam) {
            client.spectateRoom(normalized);
          } else {
            client.joinRoom(normalized, preferredWeapon, initialClassId);
          }
        } else {
          setErrorMsg("Invalid room code in URL.");
        }
      }
    });

    return () => {
      client.disconnect();
      wsClientRef.current = null;
    };
  }, [isBotMode, modeParam, roomParam, watchParam, router, syncHudFromMatch, triggerCombatFeedback]);

  // Per-frame loop callback (runs inside R3F useFrame — zero React state spam)
  const handleSceneFrame = useCallback(
    (deltaSec: number) => {
      const mgr = inputMgrRef.current;
      if (!mgr) return;

      const toWorldInput = (raw: ReturnType<InputManager["sample"]>) => {
        if (cameraModeRef.current !== "third_person") return raw;
        if (Math.hypot(raw.moveX, raw.moveZ) < 1e-4) return raw;
        const local = mySlotRef.current === 0 ? f0Ref.current : f1Ref.current;
        const opp = mySlotRef.current === 0 ? f1Ref.current : f0Ref.current;
        let fwdX = opp.x - local.x;
        let fwdZ = opp.z - local.z;
        const len = Math.hypot(fwdX, fwdZ);
        if (len > 0.05) {
          fwdX /= len;
          fwdZ /= len;
        } else {
          fwdX = Math.cos(local.facing);
          fwdZ = Math.sin(local.facing);
        }
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const rawForward = -raw.moveZ;
        const rawRight = raw.moveX;
        let worldMoveX = fwdX * rawForward + rightX * rawRight;
        let worldMoveZ = fwdZ * rawForward + rightZ * rawRight;
        const wLen = Math.hypot(worldMoveX, worldMoveZ);
        if (wLen > 1) {
          worldMoveX /= wLen;
          worldMoveZ /= wLen;
        }
        return { ...raw, moveX: worldMoveX, moveZ: worldMoveZ };
      };

      if (isBotMode) {
        localAccumRef.current += deltaSec * 1000;
        let steps = 0;
        while (localAccumRef.current >= FIXED_DT_MS && steps < 4) {
          localAccumRef.current -= FIXED_DT_MS;
          steps += 1;
          prevLocalMatchRef.current = localMatchRef.current;
          const humanInput = toWorldInput(mgr.sample());
          let botInput: ReturnType<AiPracticeBot["computeInput"]>;
          if (isTrainingMode) {
            trainingBotSeqRef.current += 1;
            const seq = trainingBotSeqRef.current;
            const mode = dummyModeRef.current;
            if (mode === "idle") {
              botInput = createNeutralInput(seq);
            } else if (mode === "block") {
              botInput = { ...createNeutralInput(seq), blockHeld: true };
            } else if (mode === "parry_drill") {
              const p0 = localMatchRef.current.fighters[0];
              const p1 = localMatchRef.current.fighters[1];
              const dx = p0.x - p1.x;
              const dz = p0.z - p1.z;
              const dist = Math.hypot(dx, dz);
              const oppLightRange = getWeaponDefinition(p1.weapon).attacks.light.range;
              if (dist > oppLightRange + 0.15 && dist > 1e-4) {
                parryDrillTimerRef.current = Math.min(parryDrillTimerRef.current, 1200);
                botInput = {
                  ...createNeutralInput(seq),
                  moveX: dx / dist,
                  moveZ: dz / dist,
                };
              } else {
                parryDrillTimerRef.current += FIXED_DT_MS;
                const shouldSwing = parryDrillTimerRef.current >= 1600;
                if (shouldSwing) parryDrillTimerRef.current = 0;
                botInput = {
                  ...createNeutralInput(seq),
                  attackLight: shouldSwing,
                };
              }
            } else {
              botInput = botRef.current.computeInput(localMatchRef.current, "bot", FIXED_DT_MS);
            }
          } else {
            botInput = botRef.current.computeInput(localMatchRef.current, "bot", FIXED_DT_MS);
          }
          const result = stepMatch(
            localMatchRef.current,
            { human: humanInput, bot: botInput },
            FIXED_DT_MS,
          );
          let nextState = result.nextState;
          if (isTrainingMode) {
            const nowMs = performance.now();
            const shouldIdleRefill = autoRefillRef.current && nowMs - lastDamageAtRef.current > 2000;
            const fighters = nextState.fighters.map((f) => {
              if (autoRefillRef.current && (f.hp <= 0 || f.action === "KO")) {
                return {
                  ...f,
                  hp: f.maxHp,
                  stamina: f.maxStamina,
                  action: "IDLE" as const,
                  actionTimerMs: 0,
                  actionDurationMs: 0,
                };
              }
              if (
                shouldIdleRefill &&
                (f.hp < f.maxHp || f.stamina < f.maxStamina) &&
                (f.action === "IDLE" || f.action === "MOVE" || f.action === "BLOCK")
              ) {
                return { ...f, hp: f.maxHp, stamina: f.maxStamina };
              }
              return f;
            }) as [FighterState, FighterState];
            nextState = {
              ...nextState,
              phase: "ACTIVE",
              phaseTimerMs: 75_000,
              fighters,
            };
          }
          localMatchRef.current = nextState;
          for (const ev of result.events) {
            triggerCombatFeedback(ev);
          }
        }
        // Interpolate visual fighter positions between previous & current 30 Hz sim ticks
        // so both knights and the locked-on camera glide at native 60/120 FPS with zero stutter!
        const alpha = Math.max(0, Math.min(1, localAccumRef.current / FIXED_DT_MS));
        const interp = (prev: FighterState, curr: FighterState): FighterState => {
          let df = curr.facing - prev.facing;
          while (df > Math.PI) df -= Math.PI * 2;
          while (df < -Math.PI) df += Math.PI * 2;
          return {
            ...curr,
            x: prev.x + (curr.x - prev.x) * alpha,
            z: prev.z + (curr.z - prev.z) * alpha,
            facing: prev.facing + df * alpha,
          };
        };
        f0Ref.current = interp(prevLocalMatchRef.current.fighters[0], localMatchRef.current.fighters[0]);
        f1Ref.current = interp(prevLocalMatchRef.current.fighters[1], localMatchRef.current.fighters[1]);
        syncHudFromMatch(localMatchRef.current);
      } else {
        const client = wsClientRef.current;
        if (!client) return;
        if (isSpectatingRef.current) {
          const i0 = sampleInterpolatedFighter(client.snapshotBuffer, 0, 70);
          const i1 = sampleInterpolatedFighter(client.snapshotBuffer, 1, 70);
          if (i0) f0Ref.current = i0;
          if (i1) f1Ref.current = i1;
          return;
        }
        onlineSendAccumRef.current += deltaSec * 1000;
        if (onlineSendAccumRef.current >= FIXED_DT_MS) {
          onlineSendAccumRef.current -= FIXED_DT_MS;
          const input = toWorldInput(mgr.sample());
          const predicted = client.recordAndStepPrediction(input, FIXED_DT_MS);
          if (predicted) {
            const localRef = mySlotRef.current === 0 ? f0Ref.current : f1Ref.current;
            localRef.x = predicted.x;
            localRef.z = predicted.z;
            localRef.facing = predicted.facing;
          }
          client.sendInput(input);
        }
        // Keep remote fighter smoothly interpolated between 30 Hz snapshots
        const otherIdx: PlayerSlot = mySlotRef.current === 0 ? 1 : 0;
        const interp = sampleInterpolatedFighter(client.snapshotBuffer, otherIdx, 70);
        if (interp) {
          if (otherIdx === 0) f0Ref.current = interp;
          else f1Ref.current = interp;
        }
      }
    },
    [isBotMode, isTrainingMode, syncHudFromMatch, triggerCombatFeedback],
  );

  const resolveBotWeapon = (humanWeapon: WeaponId, mode: "match" | WeaponId): WeaponId =>
    mode === "match" ? humanWeapon : mode;

  const handleSelectWeapon = (weapon: WeaponId) => {
    setSelectedWeapon(weapon);
    if (isBotMode) {
      let next = applyWeaponSwap(localMatchRef.current, "human", weapon);
      next = applyWeaponSwap(next, "bot", resolveBotWeapon(weapon, botWeaponMode));
      localMatchRef.current = next;
      f0Ref.current = next.fighters[0];
      f1Ref.current = next.fighters[1];
      syncHudFromMatch(next);
    } else {
      wsClientRef.current?.selectWeapon(weapon);
    }
  };

  const handleSelectBotWeaponMode = (mode: "match" | WeaponId) => {
    setBotWeaponMode(mode);
    if (isBotMode) {
      const next = applyWeaponSwap(
        localMatchRef.current,
        "bot",
        resolveBotWeapon(selectedWeapon, mode),
      );
      localMatchRef.current = next;
      f1Ref.current = next.fighters[1];
      syncHudFromMatch(next);
    }
  };

  const handleSelectTrainingClass = (cls: CharacterClassId) => {
    setTrainingClassId(cls);
    trainingClassRef.current = cls;
    if (!isTrainingMode) return;
    const weapon = selectedWeaponRef.current;
    const botWeapon = resolveBotWeapon(weapon, botWeaponModeRef.current);
    const base = startMatch(createMatchState("human", weapon, "bot", botWeapon, cls, "vanguard"));
    const active: MatchState = { ...base, phase: "ACTIVE", phaseTimerMs: 75_000 };
    localMatchRef.current = active;
    prevLocalMatchRef.current = active;
    f0Ref.current = active.fighters[0];
    f1Ref.current = active.fighters[1];
    syncHudFromMatch(active);
  };

  const handleToggleReady = () => {
    const next = !myReady;
    setMyReady(next);
    wsClientRef.current?.setReady(next);
  };

  const handleRematch = () => {
    if (isBotMode) {
      botRef.current.reset();
      const fresh = startMatch(
        createMatchState("human", selectedWeapon, "bot", resolveBotWeapon(selectedWeapon, botWeaponMode), initialClassId, "vanguard"),
      );
      localMatchRef.current = fresh;
      prevLocalMatchRef.current = fresh;
      f0Ref.current = fresh.fighters[0];
      f1Ref.current = fresh.fighters[1];
      syncHudFromMatch(fresh);
    } else {
      wsClientRef.current?.requestRematch();
    }
  };

  const handleNextRoundBot = () => {
    const next = resetForNextRound(
      localMatchRef.current,
      localMatchRef.current.roundNumber + 1,
      false,
    );
    localMatchRef.current = next;
    botRef.current.reset();
    f0Ref.current = next.fighters[0];
    f1Ref.current = next.fighters[1];
    syncHudFromMatch(next);
  };

  const handleCopyInvite = async () => {
    if (!roomCode) return;
    const url = `${window.location.origin}/?room=${roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be blocked in insecure contexts.
    }
  };

  const handleCopySpectateLink = async () => {
    if (!roomCode) return;
    const url = `${window.location.origin}/arena?room=${roomCode}&watch=1`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSpectate(true);
      setTimeout(() => setCopiedSpectate(false), 1800);
    } catch {
      // Clipboard may be blocked in insecure contexts.
    }
  };

  const handleSwitchToSpectate = () => {
    const code = roomCode || (roomParam ? normalizeRoomCode(roomParam) : "");
    if (!code) return;
    setErrorMsg(null);
    setErrorCode(null);
    wsClientRef.current?.spectateRoom(code);
  };

  const toggleMute = () => {
    updateAudioSettings({ muted: !settings.audio.muted });
  };

  const slot0Color = resolveSlotColor(0, mySlot, settings.locker.heraldryId);
  const slot1Color = resolveSlotColor(1, mySlot, settings.locker.heraldryId);

  const reconnectState: ReconnectState =
    connStatus === "connecting"
      ? "CONNECTING"
      : connStatus === "disconnected"
        ? (wsClientRef.current?.getReconnectAttempt() ?? 0) > 1
          ? "DISCONNECTED"
          : "RECONNECTING"
        : !opponentOnline && hud.phase !== "LOBBY"
          ? "OPPONENT_DISCONNECTED"
          : "CONNECTED";

  const opponentPlayer = roomState?.players.find((p) => p.id !== myPlayerId) ?? null;
  const didWinMatch = hud.matchWinnerId === myPlayerId;
  const didWinRound = hud.lastRoundWinnerId === myPlayerId;

  return (
    <div
      ref={containerRef}
      onContextMenu={(e) => e.preventDefault()}
      className="relative h-screen w-screen overflow-hidden bg-[#c7d8e8]"
    >
      {/* 3D Sunlit Medieval Arena Canvas */}
      <DuelScene
        f0Ref={f0Ref}
        f1Ref={f1Ref}
        hitStopRef={hitStopRef}
        shakeRef={shakeRef}
        vfxEventsRef={vfxEventsRef}
        localSlot={mySlot}
        cameraMode={cameraMode}
        resolutionScale={settings.video.resolutionScale}
        shadowQuality={settings.video.shadows}
        fov={settings.video.fov}
        slot0Color={slot0Color}
        slot1Color={slot1Color}
        showHitDebug={showHitDebug}
        arenaId={arenaId}
        onFrame={handleSceneFrame}
      />

      {/* Compact Arena Selector */}
      <div className="pointer-events-auto fixed bottom-3 left-3 z-20 flex items-center gap-1 rounded-full border border-[#8b7355]/35 bg-[#f6efe2]/85 p-1 text-[11px] font-semibold text-[#3d2e1e] shadow-sm backdrop-blur-sm">
        {(
          [
            { id: "colosseum", label: "Colosseum" },
            { id: "frostfall_citadel", label: "Frostfall" },
            { id: "infernal_forge", label: "Infernal Forge" },
          ] as const
        ).map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => setArenaId(a.id)}
            className={`rounded-full px-2.5 py-1 transition ${
              arenaId === a.id
                ? "bg-[#3d2e1e] text-[#f6efe2]"
                : "text-[#5c4732] hover:bg-[#3d2e1e]/10"
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      {/* Top HUD Bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-2 px-4 pt-4 sm:px-8">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-[1fr_auto_1fr] items-start gap-3">
          {/* Player 1 (Royal Cobalt) */}
          <div className="flex flex-col gap-1.5 rounded-xl border-2 border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 backdrop-blur-md">
            <div className="flex items-center justify-between text-xs font-bold tracking-wider">
              <span className="flex items-center gap-1.5 text-sky-400">
                <span>
                  P1 {!isSpectating && mySlot === 0 ? "(YOU)" : ""} · {getWeaponDefinition(hud.p0Weapon).shortName}
                </span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-200">
                  {getCharacterClass(hud.p0ClassId).label}
                </span>
              </span>
              <span className="font-mono text-sm font-extrabold text-slate-100">
                {Math.ceil(hud.p0Hp)} / {hud.p0MaxHp}
              </span>
            </div>
            <div className="h-5 w-full overflow-hidden rounded-full border border-slate-600/80 bg-slate-900/95">
              <div
                className="h-full bg-gradient-to-r from-[#0284c7] to-sky-400 transition-[width] duration-100"
                style={{ width: `${Math.max(0, Math.min(100, (hud.p0Hp / Math.max(1, hud.p0MaxHp)) * 100))}%` }}
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-900/85">
                <div
                  className="h-full bg-emerald-400/90 transition-[width] duration-75"
                  style={{ width: `${Math.max(0, Math.min(100, (hud.p0Stamina / Math.max(1, hud.p0MaxStamina)) * 100))}%` }}
                />
              </div>
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-black font-mono ${
                  hud.p0SkillCdMs > 0
                    ? "border-slate-600 bg-slate-900 text-slate-400"
                    : "border-cyan-400/80 bg-cyan-950/80 text-cyan-200"
                }`}
                title={getCharacterClass(hud.p0ClassId).skillLabel}
              >
                {hud.p0SkillCdMs > 0 ? Math.ceil(hud.p0SkillCdMs / 1000) : "E"}
              </span>
            </div>
            <div className="mt-0.5 flex gap-1.5">
              {[0, 1].map((pip) => (
                <span
                  key={pip}
                  className={`h-2.5 w-6 rounded-sm ${
                    hud.p0Rounds > pip ? "bg-[#0284c7]" : "bg-slate-800 ring-1 ring-slate-700"
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Center Round Timer */}
          <div className="flex flex-col items-center rounded-xl border border-slate-700/80 bg-slate-950/85 px-4 py-1.5 backdrop-blur">
            <span className="text-[10px] font-bold tracking-[0.22em] text-slate-400 uppercase">
              Round {hud.roundNumber}
            </span>
            <span className="font-mono text-2xl font-black leading-none text-white">
              {hud.phase === "COUNTDOWN"
                ? Math.max(1, hud.timerSec)
                : String(hud.timerSec).padStart(2, "0")}
            </span>
          </div>

          {/* Player 2 (Burnt Amber) */}
          <div className="flex flex-col items-end gap-1.5 rounded-xl border-2 border-slate-700/80 bg-slate-950/80 px-3.5 py-2.5 backdrop-blur-md">
            <div className="flex w-full items-center justify-between text-xs font-bold tracking-wider">
              <span className="font-mono text-sm font-extrabold text-slate-100">
                {Math.ceil(hud.p1Hp)} / {hud.p1MaxHp}
              </span>
              <span className="flex items-center gap-1.5 text-amber-400">
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                  {getCharacterClass(hud.p1ClassId).label}
                </span>
                <span>
                  {getWeaponDefinition(hud.p1Weapon).shortName} ·{" "}
                  {isBotMode ? `BOT (${difficulty.toUpperCase()})` : `P2 ${!isSpectating && mySlot === 1 ? "(YOU)" : ""}`}
                </span>
              </span>
            </div>
            <div className="h-5 w-full overflow-hidden rounded-full border border-slate-600/80 bg-slate-900/95">
              <div
                className="ml-auto h-full bg-gradient-to-l from-[#d97706] to-amber-400 transition-[width] duration-100"
                style={{ width: `${Math.max(0, Math.min(100, (hud.p1Hp / Math.max(1, hud.p1MaxHp)) * 100))}%` }}
              />
            </div>
            <div className="flex w-full items-center gap-2">
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-black font-mono ${
                  hud.p1SkillCdMs > 0
                    ? "border-slate-600 bg-slate-900 text-slate-400"
                    : "border-amber-400/80 bg-amber-950/80 text-amber-200"
                }`}
                title={getCharacterClass(hud.p1ClassId).skillLabel}
              >
                {hud.p1SkillCdMs > 0 ? Math.ceil(hud.p1SkillCdMs / 1000) : "E"}
              </span>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-900/85">
                <div
                  className="ml-auto h-full bg-amber-200/85 transition-[width] duration-75"
                  style={{ width: `${Math.max(0, Math.min(100, (hud.p1Stamina / Math.max(1, hud.p1MaxStamina)) * 100))}%` }}
                />
              </div>
            </div>
            <div className="mt-0.5 flex gap-1.5">
              {[0, 1].map((pip) => (
                <span
                  key={pip}
                  className={`h-2.5 w-6 rounded-sm ${
                    hud.p1Rounds > pip ? "bg-[#d97706]" : "bg-slate-800 ring-1 ring-slate-700"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Top-left / top-right utility pills */}
      <div className="absolute left-4 top-32 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            wsClientRef.current?.leaveRoom();
            router.push("/");
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
        >
          <Home className="h-3.5 w-3.5" /> Exit
        </button>
        <MuteButton muted={settings.audio.muted} onToggle={toggleMute} />
        <button
          type="button"
          onClick={() =>
            setCameraMode((prev) => (prev === "third_person" ? "classic" : "third_person"))
          }
          title={`Toggle camera angle (${formatKeyCode(settings.keybinds.camera)})`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
        >
          <Camera className="h-3.5 w-3.5" />{" "}
          {cameraMode === "third_person" ? "Third-Person" : "3/4 Arena"}
        </button>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          title="Settings (Esc)"
          aria-label="Open settings"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
        >
          <Settings className="h-3.5 w-3.5" /> Settings
        </button>
      </div>

      <div className="absolute right-4 top-32 z-20 flex flex-wrap items-center justify-end gap-2">
        {!isBotMode && isSpectating && (
          <>
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/60 bg-slate-950/90 px-2.5 py-1.5 text-xs font-black tracking-wider text-rose-300 uppercase">
              <Eye className="h-3.5 w-3.5 text-rose-400" />
              LIVE · SPECTATING ({roomState?.spectatorCount ?? 1})
            </div>
            {roomCode && (
              <button
                type="button"
                onClick={handleCopySpectateLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-slate-950/85 px-2.5 py-1.5 text-xs font-bold text-cyan-300 hover:bg-slate-900"
              >
                {copiedSpectate ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedSpectate ? "Copied!" : "Spectate Link"}
              </button>
            )}
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/85 p-1 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setCameraMode("classic")}
                className={`rounded px-2 py-0.5 transition ${
                  cameraMode === "classic"
                    ? "bg-cyan-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                3/4 Arena
              </button>
              <button
                type="button"
                onClick={() => {
                  setMySlot(0);
                  mySlotRef.current = 0;
                  setCameraMode("third_person");
                }}
                className={`rounded px-2 py-0.5 transition ${
                  cameraMode === "third_person" && mySlot === 0
                    ? "bg-sky-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Follow P1
              </button>
              <button
                type="button"
                onClick={() => {
                  setMySlot(1);
                  mySlotRef.current = 1;
                  setCameraMode("third_person");
                }}
                className={`rounded px-2 py-0.5 transition ${
                  cameraMode === "third_person" && mySlot === 1
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                Follow P2
              </button>
            </div>
          </>
        )}
        {!isBotMode && !isSpectating && (roomState?.spectatorCount ?? 0) > 0 && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs font-semibold text-slate-300">
            <Eye className="h-3.5 w-3.5 text-cyan-400" />
            Spectators: {roomState?.spectatorCount}
          </div>
        )}
        {!isBotMode && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1.5 text-xs font-mono text-slate-300">
            <Wifi
              className={`h-3.5 w-3.5 ${
                connStatus === "connected" ? "text-emerald-400" : "text-rose-400"
              }`}
            />
            {roomCode && <span className="text-white">{roomCode}</span>}
          </div>
        )}
        {settings.video.showFps && <PerfBadge pingMs={isBotMode ? null : latencyMs} />}
      </div>

      {/* Floating Combat Callout */}
      {callout && (
        <div
          key={callout.id}
          className={`callout-pop pointer-events-none absolute left-1/2 top-1/3 z-30 text-4xl font-black tracking-[0.14em] uppercase ${callout.colorClass}`}
        >
          {callout.label}
        </div>
      )}

      {/* Countdown Banner */}
      {hud.phase === "COUNTDOWN" && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <div className="rounded-3xl border border-slate-700/60 bg-slate-950/70 px-10 py-6 text-center backdrop-blur">
            <p className="text-xs font-bold tracking-[0.3em] text-cyan-400 uppercase">
              Round {hud.roundNumber}
            </p>
            <p className="mt-1 font-mono text-7xl font-black text-white">
              {Math.max(1, hud.timerSec)}
            </p>
          </div>
        </div>
      )}

      {/* Reconnect / Disconnect Banner */}
      {!isBotMode && (
        <ReconnectBanner
          status={reconnectState}
          attempt={wsClientRef.current?.getReconnectAttempt() ?? 1}
          onReturnToLobby={() => {
            wsClientRef.current?.leaveRoom();
            router.push("/");
          }}
        />
      )}

      {/* Online Pre-Match Lobby Overlay */}
      {!isBotMode && !isSpectating && hud.phase === "LOBBY" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#06090f]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-slate-950/95 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold tracking-[0.22em] text-cyan-400 uppercase">
                  Private Duel Lobby
                </p>
                <h2 className="mt-1 font-mono text-3xl font-black tracking-[0.2em] text-white">
                  {roomCode || "······"}
                </h2>
              </div>
              {roomCode && (
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-bold text-cyan-300 transition hover:bg-cyan-500/20"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied!" : "Copy Invite Link"}
                </button>
              )}
            </div>

            {errorMsg && (
              <div className="mt-4 flex flex-col gap-2 rounded-xl border border-rose-500/50 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-200">
                <span>{errorMsg}</span>
                {errorCode === "ROOM_FULL" && (roomCode || roomParam) && (
                  <button
                    type="button"
                    onClick={handleSwitchToSpectate}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-xs font-black tracking-wider text-slate-950 uppercase transition hover:bg-cyan-300"
                  >
                    <Eye className="h-3.5 w-3.5" /> Watch Live (Spectate)
                  </button>
                )}
              </div>
            )}

            {/* Weapon Selector */}
            <div className="mt-6">
              <p className="mb-2 text-xs font-bold tracking-wider text-slate-400 uppercase">
                Choose Your Weapon
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {WEAPON_LIST.map((w) => {
                  const active = selectedWeapon === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => handleSelectWeapon(w.id)}
                      className={`rounded-xl border p-3 text-left transition ${
                        active
                          ? "border-cyan-400 bg-cyan-500/10"
                          : "border-slate-700 bg-slate-900/70 hover:border-slate-500"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                        {w.id === "sword_shield" ? (
                          <Swords className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                        ) : w.id === "great_sword" ? (
                          <Shield className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        ) : (
                          <Flame className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        {w.name}
                      </div>
                      <p className="mt-1 text-[10px] leading-snug text-slate-400">{w.tagline}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Opponent status */}
            <div className="mt-5 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs">
              <span className="text-slate-400">Opponent</span>
              {opponentPlayer ? (
                <span className="font-semibold text-emerald-400">
                  Joined · {getWeaponDefinition(opponentPlayer.weapon).name} ·{" "}
                  {opponentPlayer.ready ? "READY" : "Selecting"}
                </span>
              ) : (
                <span className="text-amber-300">Waiting for friend to open invite link...</span>
              )}
            </div>

            <button
              type="button"
              onClick={handleToggleReady}
              disabled={connStatus !== "connected"}
              className={`mt-5 w-full rounded-xl py-3 text-sm font-black tracking-[0.15em] uppercase transition ${
                myReady
                  ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                  : "bg-cyan-400 text-slate-950 hover:bg-cyan-300"
              } disabled:opacity-50`}
            >
              {myReady ? "READY ✓ (Click to Cancel)" : "READY FOR DUEL"}
            </button>
          </div>
        </div>
      )}

      {/* Between-Round Overlay (allows weapon swap) */}
      {hud.phase === "ROUND_END" && !isSpectating && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#06090f]/60 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-950/95 p-6 text-center shadow-2xl">
            <p className="text-xs font-bold tracking-[0.25em] text-slate-400 uppercase">
              Round {hud.roundNumber} Complete · {hud.lastRoundReason}
            </p>
            <h2
              className={`mt-1 text-3xl font-black tracking-wide ${
                hud.lastRoundWinnerId === null
                  ? "text-slate-200"
                  : didWinRound
                    ? "text-cyan-400"
                    : "text-amber-400"
              }`}
            >
              {hud.lastRoundWinnerId === null
                ? "DRAW"
                : didWinRound
                  ? "ROUND VICTORY"
                  : "ROUND LOST"}
            </h2>

            <p className="mt-4 text-xs text-slate-400 uppercase tracking-wider">
              Swap Weapon Before Next Round
            </p>
            <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {WEAPON_LIST.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => handleSelectWeapon(w.id)}
                  className={`rounded-lg border px-2 py-2 text-[11px] font-bold transition ${
                    selectedWeapon === w.id
                      ? "border-cyan-400 bg-cyan-500/15 text-white"
                      : "border-slate-700 bg-slate-900 text-slate-400 hover:text-white"
                  }`}
                >
                  {w.name}
                </button>
              ))}
            </div>

            {isBotMode && (
              <div className="mt-3">
                <p className="text-[11px] text-slate-400 uppercase tracking-wider">
                  Bot Weapon
                </p>
                <div className="mt-1.5 grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {(
                    [
                      { id: "match", label: "Match Mine" },
                      { id: "sword_shield", label: "Sword" },
                      { id: "great_sword", label: "Great Sword" },
                      { id: "iron_gauntlets", label: "Gauntlets" },
                      { id: "battle_axe", label: "Battle Axe" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectBotWeaponMode(opt.id)}
                      className={`rounded-lg border px-1.5 py-1.5 text-[10px] font-bold transition ${
                        botWeaponMode === opt.id
                          ? "border-amber-400 bg-amber-500/15 text-amber-200"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isBotMode ? (
              <button
                type="button"
                onClick={handleNextRoundBot}
                className="mt-4 w-full rounded-xl bg-cyan-400 py-2.5 text-sm font-black tracking-wider text-slate-950 hover:bg-cyan-300"
              >
                NEXT ROUND ({Math.max(1, hud.timerSec)}s)
              </button>
            ) : (
              <button
                type="button"
                onClick={handleToggleReady}
                className="mt-4 w-full rounded-xl bg-cyan-400 py-2.5 text-sm font-black tracking-wider text-slate-950 hover:bg-cyan-300"
              >
                {myReady ? "WAITING FOR OPPONENT..." : `READY (${Math.max(1, hud.timerSec)}s)`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Match End Overlay */}
      {hud.phase === "MATCH_END" && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#06090f]/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-950/95 p-7 text-center shadow-2xl">
            <p className="text-xs font-bold tracking-[0.28em] text-slate-400 uppercase">
              Best of 3 Complete
            </p>
            <h2
              className={`mt-2 text-4xl font-black tracking-wider ${
                didWinMatch ? "text-cyan-400" : "text-amber-400"
              }`}
            >
              {didWinMatch ? "VICTORY" : "DEFEAT"}
            </h2>
            <p className="mt-2 font-mono text-lg text-slate-300">
              {hud.p0Rounds} — {hud.p1Rounds}
            </p>

            <div className="mt-6 flex flex-col gap-2.5">
              {!isSpectating && (
                <button
                  type="button"
                  onClick={handleRematch}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 py-3 text-sm font-black tracking-wider text-slate-950 transition hover:bg-cyan-300"
                >
                  <RotateCcw className="h-4 w-4" /> INSTANT REMATCH
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  wsClientRef.current?.leaveRoom();
                  router.push("/");
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-sm font-semibold text-slate-300 hover:text-white"
              >
                Back to Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Opponent Emote Toast */}
      {opponentEmote && (
        <div
          key={opponentEmote.seq}
          className="pointer-events-none fixed left-1/2 top-36 z-30 -translate-x-1/2 animate-bounce"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-slate-600/80 bg-slate-950/90 px-4 py-1.5 text-xs font-black tracking-wide text-amber-200 shadow-xl backdrop-blur-md">
            <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
            <span>P{opponentEmote.slot + 1}:</span>
            <span className="text-white">{opponentEmote.label}</span>
          </div>
        </div>
      )}

      {/* Training Dojo Panel */}
      {isTrainingMode && (
        <TrainingPanel
          dummyMode={dummyMode}
          onDummyModeChange={setDummyMode}
          autoRefill={autoRefill}
          onToggleAutoRefill={() => setAutoRefill((prev) => !prev)}
          showHitDebug={showHitDebug}
          onToggleHitDebug={() => setShowHitDebug((prev) => !prev)}
          onReset={handleTrainingReset}
          classId={trainingClassId}
          onSelectClass={handleSelectTrainingClass}
          weaponId={selectedWeapon}
          onSelectWeapon={handleSelectWeapon}
          playerAction={trainingPlayerAction}
          dummyAction={trainingDummyAction}
          lastFeedback={trainingFeedback}
        />
      )}

      {/* Quick Emote Bar (Z) & Settings Drawer (Esc) */}
      {!isSpectating && (
        <QuickEmoteBar
          disabled={settingsOpen}
          open={emoteOpen}
          onOpenChange={setEmoteOpen}
          onEmote={(id) => {
            if (!isBotMode) wsClientRef.current?.sendEmote(id as EmoteId);
          }}
        />
      )}
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {/* Compact Keyboard-First Control Strip */}
      {!isSpectating && (
        <footer className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-full border border-slate-700/90 bg-slate-950/85 px-5 py-1.5 font-mono text-[11px] text-slate-300 shadow-lg backdrop-blur-md">
            <span><strong className="text-white">WASD</strong> Move</span>
            <span><strong className="text-white">{formatKeyCode(settings.keybinds.light)}</strong> Light</span>
            <span><strong className="text-white">{formatKeyCode(settings.keybinds.heavy)}</strong> Heavy</span>
            <span><strong className="text-sky-400">{formatKeyCode(settings.keybinds.block)}</strong> Block/Parry</span>
            <span><strong className="text-white">{formatKeyCode(settings.keybinds.dodge)}</strong> Dodge</span>
            <span><strong className="text-cyan-300">{formatKeyCode(settings.keybinds.skill)}</strong> Skill</span>
            <span><strong className="text-white">{formatKeyCode(settings.keybinds.camera)}</strong> Camera</span>
            <span><strong className="text-amber-300">{formatKeyCode(settings.keybinds.emote)}</strong> Emotes</span>
          </div>
        </footer>
      )}
    </div>
  );
}

export default function ArenaPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#c7d8e8]" />}>
      <ArenaContent />
    </Suspense>
  );
}
