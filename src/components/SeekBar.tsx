import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, View, type DimensionValue } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../theme/ThemeProvider";
import { seekPositionForX, shouldClaimSeekDrag } from "../lib/seekGestures";

type Props = {
  identity: string;
  position: number;
  duration: number;
  label?: string;
  onSeek: (seconds: number) => Promise<void> | void;
  onPreview?: (seconds: number | null) => void;
  onInteractionChange?: (active: boolean) => void;
};
export default function SeekBar(props: Props) {
  const theme = useTheme();
  const current = useRef(props); current.current = props;
  const width = useRef(0), active = useRef(false), suppressTap = useRef(false), operation = useRef(0);
  const touch = useRef({ x: 0, y: 0, identity: props.identity, duration: props.duration, width: 0 });
  const [preview, setPreview] = useState<number | null>(null);
  const showPreview = (value: number | null) => {
    setPreview(value); current.current.onPreview?.(value);
  };
  const cancel = () => {
    ++operation.current; active.current = false; suppressTap.current = true;
    showPreview(null); current.current.onInteractionChange?.(false);
  };
  useEffect(() => {
    cancel();
    return () => {
      ++operation.current; active.current = false;
      current.current.onPreview?.(null); current.current.onInteractionChange?.(false);
    };
  }, [props.identity, Number.isFinite(props.duration) && props.duration > 0]);

  const commit = (value: number | null, identity: string) => {
    if (value === null || !Number.isFinite(value) || !Number.isFinite(current.current.duration) || current.current.duration <= 0 || identity !== current.current.identity) { cancel(); return; }
    const target = Math.min(current.current.duration, Math.max(0, value));
    const token = ++operation.current;
    active.current = false; current.current.onInteractionChange?.(false);
    showPreview(target);
    void Promise.resolve().then(() => {
      if (token !== operation.current || identity !== current.current.identity || !Number.isFinite(current.current.duration) || current.current.duration <= 0) return;
      return current.current.onSeek(Math.min(current.current.duration, target));
    }).catch(error => console.warn("Playback position could not be changed", error)).finally(() => {
      if (token === operation.current && identity === current.current.identity) showPreview(null);
    });
  };
  const handlers = useRef({ cancel, commit, showPreview });
  handlers.current = { cancel, commit, showPreview };
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) =>
      current.current.duration > 0 && Number.isFinite(current.current.duration) && width.current > 0 && shouldClaimSeekDrag(gesture),
    onMoveShouldSetPanResponderCapture: (_event, gesture) =>
      current.current.duration > 0 && Number.isFinite(current.current.duration) && width.current > 0 && shouldClaimSeekDrag(gesture),
    onPanResponderGrant: (_event, gesture) => {
      if (touch.current.identity !== current.current.identity) return;
      suppressTap.current = true; active.current = true; ++operation.current;
      current.current.onInteractionChange?.(true);
      handlers.current.showPreview(seekPositionForX(touch.current.x + gesture.dx, touch.current.width, touch.current.duration));
    },
    onPanResponderMove: (_event, gesture) => {
      if (!active.current) return;
      if ((gesture.numberActiveTouches ?? 1) !== 1 || touch.current.identity !== current.current.identity) { handlers.current.cancel(); return; }
      handlers.current.showPreview(seekPositionForX(touch.current.x + gesture.dx, touch.current.width, touch.current.duration));
    },
    onPanResponderRelease: (_event, gesture) => {
      if (!active.current) return;
      handlers.current.commit(seekPositionForX(touch.current.x + gesture.dx, touch.current.width, touch.current.duration), touch.current.identity);
    },
    onPanResponderTerminate: () => handlers.current.cancel(),
    onPanResponderTerminationRequest: () => !active.current,
  }), []);
  const valid = Number.isFinite(props.duration) && props.duration > 0;
  const shown = preview ?? props.position;
  const percentage = valid && Number.isFinite(shown) ? Math.min(100, Math.max(0, shown / props.duration * 100)) : 0;
  return (
    <View testID="player-seek-bar" {...pan.panHandlers}
      onLayout={event => {
        const next = event.nativeEvent.layout.width;
        if (active.current && Math.abs(next - width.current) > 1) cancel();
        width.current = next;
      }}
      onTouchStart={event => {
        suppressTap.current = false;
        touch.current = { x: event.nativeEvent.locationX, y: event.nativeEvent.pageY, identity: current.current.identity, duration: current.current.duration, width: width.current };
      }}
      onTouchCancel={cancel}
      style={{ height: 32, justifyContent: "center" }}>
      <Pressable testID="player-seek-touch" disabled={!valid} accessibilityRole="adjustable"
        accessibilityLabel={props.label || "Playback seek position"}
        accessibilityState={{ disabled: !valid }}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(percentage) }}
        accessibilityActions={[{ name: "increment", label: "Forward 15 seconds" }, { name: "decrement", label: "Back 15 seconds" }]}
        onAccessibilityAction={event => {
          if (!valid) return;
          const delta = event.nativeEvent.actionName === "increment" ? 15 : event.nativeEvent.actionName === "decrement" ? -15 : 0;
          if (delta) commit(Math.min(props.duration, Math.max(0, props.position + delta)), props.identity);
        }}
        onPress={event => {
          if (suppressTap.current) { suppressTap.current = false; return; }
          if (touch.current.identity !== current.current.identity || Math.abs(event.nativeEvent.pageY - touch.current.y) > 8) return;
          commit(seekPositionForX(event.nativeEvent.locationX, width.current, current.current.duration), touch.current.identity);
        }}
        style={{ height: 32, justifyContent: "center" }}>
        <View pointerEvents="none" testID="player-progress" accessible={false}
          accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(percentage) }}
          style={{ height: 5, borderRadius: 3, overflow: "hidden", backgroundColor: theme.appBackground, borderBottomWidth: 1, borderBottomColor: theme.divider }}>
          <LinearGradient colors={[theme.brandPrimary, theme.brandSecondary]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
            style={{ height: "100%", borderRadius: 3, width: (percentage + "%") as DimensionValue }} />
        </View>
        {valid && <View pointerEvents="none" testID="player-seek-thumb" style={{ position: "absolute", left: (percentage + "%") as DimensionValue, width: 14, height: 14, borderRadius: 7, marginLeft: -7, backgroundColor: theme.brandPrimary, borderWidth: 2, borderColor: theme.textPrimary }} />}
      </Pressable>
    </View>
  );
}
