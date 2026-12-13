import { useState } from 'react';
import { Modal, Pressable, TextInput, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { api, cachedGet } from '../lib/api';
import { useChildren } from '../lib/children';
import { fmtDate } from '../lib/format';
import type { AttendanceItem } from '../lib/types';
import { Badge, Button, C, Card, Empty, ErrorText, Loader, s, Screen, T } from '../components/ui';
import { useBrand } from '../lib/brand';

type Data = { items: AttendanceItem[]; summary: { absences: number; lates: number; toJustify: number } };

export default function Absences() {
  useBrand();
  const { current } = useChildren();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['attendance', current?.id], queryFn: () => cachedGet<Data>(`/parent/children/${current!.id}/attendance`), enabled: !!current });
  const [item, setItem] = useState<AttendanceItem | null>(null);
  const [reason, setReason] = useState('');
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const m = useMutation({
    mutationFn: async () => {
      await api.post(`/attendance/${item!.id}/justify`, { reason });
      if (photo) {
        const fd = new FormData();
        fd.append('ownerType', 'attendance'); fd.append('ownerId', item!.id);
        fd.append('files', { uri: photo.uri, name: photo.fileName ?? 'justificatif.jpg', type: photo.mimeType ?? 'image/jpeg' } as unknown as Blob);
        await api.post('/files', fd);
      }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); setItem(null); setReason(''); setPhoto(null); },
  });
  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    const r = perm.granted ? await ImagePicker.launchCameraAsync({ quality: 0.6 }) : await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
    if (!r.canceled) setPhoto(r.assets[0]);
  };
  const d = q.data;
  return (
    <Screen onRefresh={() => q.refetch()} refreshing={q.isRefetching}>
      {q.isLoading || !d ? <Loader /> : (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[[d.summary.absences, 'absences'], [d.summary.lates, 'retards'], [d.summary.toJustify, 'à justifier']].map(([v, l]) => (
              <Card key={l} style={{ flex: 1, alignItems: 'center', ...(l === 'à justifier' && v ? { backgroundColor: '#fffbeb', borderColor: '#fcd34d' } : {}) }}><T size={22} bold>{v}</T><T muted size={12}>{l}</T></Card>
            ))}
          </View>
          {!d.items.length ? <Empty text="Aucune absence ni retard. Bravo !" /> : d.items.map((a) => (
            <Card key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Badge tone={a.type === 'ABSENCE' ? 'red' : 'amber'}>{a.type === 'ABSENCE' ? 'Absence' : `Retard ${a.minutesLate ?? ''} min`}</Badge>
                <T bold style={{ marginTop: 4 }}>{fmtDate(a.date, { weekday: 'long', day: 'numeric', month: 'long' })}</T>
                <T muted size={12}>{a.session}{a.justificationReason ? ` · « ${a.justificationReason} »` : ''}</T>
              </View>
              {a.type === 'ABSENCE' && (a.justificationStatus === 'ACCEPTED' ? <Badge tone="green">Justifiée</Badge>
                : a.justificationStatus === 'PENDING' ? <Badge tone="amber">En examen</Badge>
                : <Pressable onPress={() => setItem(a)} accessibilityRole="button" style={{ backgroundColor: C.brand600, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 }}><T bold size={13} style={{ color: 'white' }}>{a.justificationStatus === 'REJECTED' ? 'Renvoyer' : 'Justifier'}</T></Pressable>)}
            </Card>
          ))}
        </>
      )}
      <Modal visible={!!item} animationType="slide" transparent onRequestClose={() => setItem(null)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.4)' }}>
          <View style={{ backgroundColor: 'white', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, gap: 12 }}>
            <T size={18} bold>Justifier l’absence</T>
            <T muted>{item && fmtDate(item.date, { weekday: 'long', day: 'numeric', month: 'long' })} · {item?.session}</T>
            <ErrorText error={m.error} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {['Maladie', 'Rendez-vous médical', 'Événement familial', 'Transport'].map((r) => (
                <Pressable key={r} onPress={() => setReason(r)} accessibilityRole="radio" accessibilityState={{ checked: reason === r }} style={{ backgroundColor: reason === r ? C.brand50 : '#f1f5f9', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }}><T size={13}>{r}</T></Pressable>
              ))}
            </View>
            <TextInput accessibilityLabel="Motif de l’absence…" style={[s.input, { minHeight: 80, textAlignVertical: 'top' }]} multiline placeholder="Motif de l’absence…" value={reason} onChangeText={setReason} />
            <Button title={photo ? 'Photo jointe ✓ (changer)' : 'Photographier le certificat (facultatif)'} icon="camera-outline" variant="secondary" onPress={takePhoto} />
            <Button title="Envoyer à l’école" onPress={() => m.mutate()} loading={m.isPending} disabled={reason.length < 3} />
            <Button title="Annuler" variant="secondary" onPress={() => setItem(null)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
