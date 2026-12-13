import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useChildren } from '../../lib/children';
import type { Contact } from '../../lib/types';
import { Button, C, ErrorText, s, Section, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export default function NewMessage() {
  useBrand();
  const { children, current } = useChildren();
  const qc = useQueryClient();
  const [studentId, setStudentId] = useState(current?.id ?? '');
  const [staffId, setStaffId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const contacts = useQuery({ queryKey: ['contacts', studentId], queryFn: () => api.get<Contact[]>(`/conversations/contacts?studentId=${studentId}`), enabled: !!studentId });
  const m = useMutation({
    mutationFn: () => api.post<{ id: string }>('/conversations', { studentId, staffId, subject, body }),
    onSuccess: (c) => { qc.invalidateQueries({ queryKey: ['conversations'] }); router.replace(`/messages/${c.id}`); },
  });
  const chip = (active: boolean) => ({ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: active ? C.brand600 : C.border, backgroundColor: active ? C.brand50 : 'white' });
  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, gap: 10 }} keyboardShouldPersistTaps="handled">
      <ErrorText error={m.error} />
      <Section>Concernant</Section>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {children.map((c) => <Pressable key={c.id} accessibilityRole="radio" accessibilityState={{ checked: c.id === studentId }} style={chip(c.id === studentId)} onPress={() => { setStudentId(c.id); setStaffId(''); }}><T bold={c.id === studentId}>{c.firstName}</T></Pressable>)}
      </View>
      <Section>Destinataire</Section>
      <View style={{ gap: 6 }}>
        {contacts.data?.map((c) => (
          <Pressable key={c.id} accessibilityRole="radio" accessibilityState={{ checked: c.id === staffId }} style={chip(c.id === staffId)} onPress={() => setStaffId(c.id)}>
            <T bold>{c.name}</T><T muted size={12}>{c.subjects.length ? c.subjects.join(', ') : c.role}</T>
          </Pressable>
        ))}
      </View>
      <TextInput accessibilityLabel="Objet" style={s.input} placeholder="Objet" value={subject} onChangeText={setSubject} />
      <TextInput accessibilityLabel="Votre message" style={[s.input, { minHeight: 120, textAlignVertical: 'top' }]} placeholder="Votre message" multiline value={body} onChangeText={setBody} />
      <Button title="Envoyer" icon="send-outline" onPress={() => m.mutate()} loading={m.isPending} disabled={!staffId || !subject || !body} />
    </ScrollView>
  );
}
