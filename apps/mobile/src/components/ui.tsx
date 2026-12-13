import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useChildren } from '../lib/children';
import { onOffline, isOffline } from '../lib/api';
import { CHILD_COLORS } from '../lib/format';

/** Couleurs de l'application, remplacées au démarrage par la marque de l'établissement (lib/brand.ts). */
export const C = {
  brand: '#064e3b', onBrand: '#ffffff', brand600: '#047857', brand50: '#ecfdf5', accent: '#d4a017', bg: '#f8fafc', card: '#ffffff',
  text: '#0f172a', muted: '#64748b', faint: '#94a3b8', border: '#e2e8f0', red: '#dc2626', green: '#047857', amber: '#b45309',
  /** Surfaces et bordures secondaires (pistes de progression, puces, champs). */
  track: '#f1f5f9', borderStrong: '#cbd5e1', segment: '#e2e8f0',
  /** Fonds d'alerte et de mise en avant. */
  warnBg: '#fffbeb', warnBorder: '#fcd34d', dangerBg: '#fef2f2', dangerText: '#b91c1c', highlightBorder: '#c7d2fe',
  onAccent: '#451a03',
};

/** Badges : fond teinté et texte foncé (contraste ≥ 4,5:1). */
const BADGE_TONES = { gray: ['#f1f5f9', '#334155'], blue: ['#eef2ff', '#253b9c'], green: ['#ecfdf5', '#047857'], amber: ['#fffbeb', '#b45309'], red: ['#fef2f2', '#b91c1c'], violet: ['#f5f3ff', '#6d28d9'] } as const;

/**
 * Couleur de texte lisible tirée d'une couleur de marque (thème d'école) : assombrie jusqu'à 4,6:1 sur fond blanc.
 * Les thèmes des écoles peuvent choisir des verts ou des orange trop clairs pour du texte.
 */
export function ink(hex: string | null | undefined, fallback = '#334155') {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  const lum = (r: number, g: number, b: number) => [r, g, b].map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 0; k < 20 && 1.05 / (lum(r, g, b) + 0.05) < 4.6; k++) [r, g, b] = [r, g, b].map((c) => Math.round(c * 0.88));
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function Screen({ children, onRefresh, refreshing = false, switcher = true }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean; switcher?: boolean }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <OfflineBanner />
      {switcher && <ChildSwitcher />}
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} /> : undefined}>
        {children}
      </ScrollView>
    </View>
  );
}

/**
 * Écran à liste longue ou de taille inconnue : FlatList virtualisée (rendu par lots), mêmes marges,
 * bandeau hors connexion et tirer-pour-actualiser que Screen.
 */
export function ListScreen<I>({ data, renderItem, keyExtractor, header, empty, onRefresh, refreshing = false, switcher = true }: {
  data: readonly I[]; renderItem: (item: I) => ReactElement; keyExtractor: (item: I) => string; header?: ReactElement | null; empty?: ReactElement | null;
  onRefresh?: () => void; refreshing?: boolean; switcher?: boolean;
}) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <OfflineBanner />
      {switcher && <ChildSwitcher />}
      <FlatList data={data} keyExtractor={keyExtractor} renderItem={({ item }) => renderItem(item)}
        ListHeaderComponent={header ?? undefined} ListEmptyComponent={empty ?? undefined}
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 12 }}
        initialNumToRender={10} maxToRenderPerBatch={10} windowSize={7}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.brand} /> : undefined} />
    </View>
  );
}

function OfflineBanner() {
  const [off, setOff] = useState(isOffline);
  useEffect(() => onOffline(setOff), []);
  if (!off) return null;
  return (
    <View accessibilityLiveRegion="polite" accessibilityRole="text" style={{ backgroundColor: C.accent, paddingVertical: 4, flexDirection: 'row', justifyContent: 'center', gap: 6, alignItems: 'center' }}>
      <Ionicons name="cloud-offline-outline" size={14} color={C.onAccent} />
      <Text style={{ fontSize: 12, color: C.onAccent, fontWeight: '600' }}>Hors connexion — dernières données enregistrées</Text>
    </View>
  );
}

export function Avatar({ name, index, size = 36 }: { name: string; index: number; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: CHILD_COLORS[index % CHILD_COLORS.length], alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: 'white', fontWeight: '700', fontSize: size * 0.42 }}>{name[0]}</Text>
    </View>
  );
}

/** Sélecteur d'enfant permanent en haut des écrans. */
export function ChildSwitcher() {
  const { children, current, select } = useChildren();
  if (children.length <= 1) return null;
  return (
    <View style={{ backgroundColor: 'white', borderBottomWidth: 1, borderColor: C.border }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 10, gap: 8 }}>
        {children.map((c, i) => {
          const active = c.id === current?.id;
          return (
            <Pressable key={c.id} onPress={() => select(c.id)} accessibilityRole="button" accessibilityState={{ selected: active }} accessibilityLabel={`${c.firstName}, ${c.className}`}
              style={[s.chip, active ? { backgroundColor: CHILD_COLORS[i % CHILD_COLORS.length], borderColor: 'transparent' } : null]}>
              <Avatar name={c.firstName} index={i} size={26} />
              <Text style={{ fontWeight: '600', color: active ? 'white' : C.text }}>{c.firstName}</Text>
              <Text style={{ fontSize: 12, color: active ? 'rgba(255,255,255,0.92)' : C.muted }}>{c.className}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const body = <View style={[s.card, style]}>{children}</View>;
  return onPress ? <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>{body}</Pressable> : body;
}

export const T = ({ children, style, muted, bold, size, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; muted?: boolean; bold?: boolean; size?: number; numberOfLines?: number }) => (
  <Text numberOfLines={numberOfLines} style={[{ color: muted ? C.muted : C.text, fontWeight: bold ? '700' : '400', fontSize: size ?? 14 }, style]}>{children}</Text>
);

export function Title({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  return <View style={{ marginBottom: 4 }}><T size={22} bold>{children}</T>{subtitle && <T muted size={13}>{subtitle}</T>}</View>;
}

export function Section({ children }: { children: ReactNode }) {
  return <T size={12} bold style={{ color: C.muted, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 8 }}>{children}</T>;
}

const BADGE = BADGE_TONES;
export function Badge({ children, tone = 'gray' }: { children: ReactNode; tone?: keyof typeof BADGE }) {
  return <View style={{ backgroundColor: BADGE[tone][0], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' }}><Text style={{ color: BADGE[tone][1], fontSize: 11, fontWeight: '600' }}>{children}</Text></View>;
}

export function Button({ title, onPress, icon, variant = 'primary', disabled, loading }: { title: string; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap; variant?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; loading?: boolean }) {
  const bg = variant === 'primary' ? C.brand600 : variant === 'danger' ? C.red : 'white';
  const fg = variant === 'secondary' ? C.text : 'white';
  return (
    <Pressable onPress={onPress} disabled={disabled || loading} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1, borderWidth: variant === 'secondary' ? 1 : 0 }]}>
      {loading ? <ActivityIndicator color={fg} /> : <>{icon && <Ionicons name={icon} size={18} color={fg} />}<Text style={{ color: fg, fontWeight: '600', fontSize: 15 }}>{title}</Text></>}
    </Pressable>
  );
}

export function Loader() { return <View style={{ padding: 48 }}><ActivityIndicator color={C.brand} size="large" accessibilityLabel="Chargement" /></View>; }
export function Empty({ text, icon = 'checkmark-circle-outline' }: { text: string; icon?: keyof typeof Ionicons.glyphMap }) {
  return <Card style={{ alignItems: 'center', paddingVertical: 32, gap: 8 }}><Ionicons name={icon} size={32} color={C.faint} importantForAccessibility="no" accessibilityElementsHidden /><T muted style={{ textAlign: 'center' }}>{text}</T></Card>;
}
export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ backgroundColor: C.dangerBg, borderRadius: 10, padding: 10 }}><Text style={{ color: C.dangerText }}>{(error as Error).message}</Text></View>;
}

export function Segmented<V extends string>({ value, onChange, items }: { value: V; onChange: (v: V) => void; items: { value: V; label: string }[] }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: C.segment, borderRadius: 10, padding: 3 }}>
      {items.map((i) => (
        <Pressable key={i.value} onPress={() => onChange(i.value)} accessibilityRole="tab" accessibilityState={{ selected: value === i.value }} style={{ flex: 1, minHeight: 36, justifyContent: 'center', paddingVertical: 8, borderRadius: 8, backgroundColor: value === i.value ? 'white' : 'transparent', alignItems: 'center' }}>
          <Text style={{ fontSize: 13, fontWeight: value === i.value ? '700' : '500', color: value === i.value ? C.brand : C.muted }}>{i.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.border },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingVertical: 4, paddingLeft: 4, paddingRight: 12, backgroundColor: 'white' },
  btn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 16, borderRadius: 12, borderColor: C.border },
  input: { borderWidth: 1, borderColor: C.borderStrong, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, backgroundColor: 'white', color: C.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
