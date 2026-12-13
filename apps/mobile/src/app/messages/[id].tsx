import { useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import type { Message } from '../../lib/types';
import { C, s, T } from '../../components/ui';
import { useBrand } from '../../lib/brand';

export default function Thread() {
  useBrand();
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const [body, setBody] = useState('');
  const list = useRef<FlatList<Message>>(null);
  const q = useQuery({ queryKey: ['thread', id], queryFn: () => api.get<{ conversation: { subject: string }; messages: Message[] }>(`/conversations/${id}/messages`), refetchInterval: 15_000 });
  const send = useMutation({ mutationFn: () => api.post(`/conversations/${id}/messages`, { body }), onSuccess: () => { setBody(''); qc.invalidateQueries({ queryKey: ['thread', id] }); } });
  useEffect(() => { qc.invalidateQueries({ queryKey: ['conversations'] }); const t = setTimeout(() => list.current?.scrollToEnd(), 100); return () => clearTimeout(t); }, [q.data?.messages.length, qc]);
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: q.data?.conversation.subject ?? 'Conversation' }} />
      <FlatList ref={list} data={q.data?.messages ?? []} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: 14, gap: 10 }}
        renderItem={({ item: m }) => (
          <View style={{ alignItems: m.mine ? 'flex-end' : 'flex-start' }}>
            <View style={{ maxWidth: '85%', backgroundColor: m.mine ? C.brand600 : 'white', borderRadius: 16, padding: 10, borderBottomRightRadius: m.mine ? 4 : 16, borderBottomLeftRadius: m.mine ? 16 : 4 }}>
              {!m.mine && <T size={12} bold style={{ color: C.brand600 }}>{m.senderName}</T>}
              <T style={{ color: m.mine ? 'white' : C.text }}>{m.body}</T>
              <T size={10} style={{ color: m.mine ? 'rgba(255,255,255,0.9)' : C.muted, textAlign: 'right', marginTop: 2 }}>{fmtDateTime(m.createdAt)}</T>
            </View>
          </View>
        )} />
      <View style={{ flexDirection: 'row', gap: 8, padding: 10, borderTopWidth: 1, borderColor: C.border, backgroundColor: 'white' }}>
        <TextInput accessibilityLabel="Votre message…" style={[s.input, { flex: 1, paddingVertical: 10 }]} placeholder="Votre message…" value={body} onChangeText={setBody} multiline />
        <Pressable onPress={() => body.trim() && send.mutate()} disabled={!body.trim() || send.isPending} accessibilityRole="button" accessibilityLabel="Envoyer le message" accessibilityState={{ disabled: !body.trim() || send.isPending }}
          style={{ backgroundColor: C.brand600, borderRadius: 12, width: 46, alignItems: 'center', justifyContent: 'center', opacity: body.trim() ? 1 : 0.5 }}>
          <Ionicons name="send" size={18} color="white" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
