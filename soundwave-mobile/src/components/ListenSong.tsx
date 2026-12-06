/**
 * Kenali lagu dari suara sekitar (seperti Shazam): rekam ±10 detik lewat mikrofon, kirim ke server
 * (/api/recognize), lalu kembalikan teks pencarian "Artis - Judul" untuk dimasukkan ke kolom cari YouTube.
 * Rekaman hanya dikirim untuk dikenali, tidak disimpan (file sementara di HP dihapus segera).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as SecureStore from 'expo-secure-store';
import { File } from 'expo-file-system';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { T } from '../lib/i18n';
import { errText, uploadFile } from '../lib/api';
import { usePlayer } from '../lib/player';
import { C, themed } from '../lib/theme';

const SECONDS = 10;
const CONSENT_KEY = 'sw_recognize_ok';

type Phase = 'consent' | 'asking' | 'listening' | 'sending' | 'fail';
export type SongHit = { title: string; artist: string; query: string };

export function ListenSong({ visible, onClose, onFound }: { visible: boolean; onClose: () => void; onFound: (hit: SongHit) => void }) {
  const player = usePlayer();
  const pRef = useRef(player); pRef.current = player;
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1 });
  const [phase, setPhase] = useState<Phase>('consent');
  const [msg, setMsg] = useState('');
  const [left, setLeft] = useState(SECONDS);
  const [retryable, setRetryable] = useState(true);
  const run = useRef(0);                 // nomor sesi: membatalkan sesi lama yang masih berjalan
  const wasPlaying = useRef(false);
  const timers = useRef<{ tick?: ReturnType<typeof setInterval>; stop?: ReturnType<typeof setTimeout> }>({});

  const clearTimers = () => { clearInterval(timers.current.tick); clearTimeout(timers.current.stop); timers.current = {}; };

  /** Kembalikan mode audio pemutar (rekaman mengubahnya) dan lanjutkan musik bila tadi diputar. */
  const restore = useCallback(async () => {
    try { await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }); } catch { /* abaikan */ }
    if (wasPlaying.current) { wasPlaying.current = false; try { pRef.current.resume(); } catch { /* abaikan */ } }
  }, []);

  const cancel = useCallback(async () => {
    run.current++;
    clearTimers();
    try { if (recorder.isRecording) await recorder.stop(); } catch { /* abaikan */ }
    try { if (recorder.uri) new File(recorder.uri).delete(); } catch { /* abaikan */ }
    await restore();
  }, [recorder, restore]);

  const fail = (text: string, again = true) => { setMsg(text); setRetryable(again); setPhase('fail'); };

  const start = useCallback(async () => {
    const my = ++run.current;
    setMsg(''); setLeft(SECONDS);
    setPhase('asking');
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (my !== run.current) return;
      if (!perm.granted) return fail(T('Izin mikrofon ditolak. Izinkan mikrofon untuk SoundWave di pengaturan HP.'), false);
      wasPlaying.current = wasPlaying.current || pRef.current.playing;
      if (pRef.current.playing) pRef.current.pause(); // agar musik SoundWave sendiri tidak ikut terekam
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, shouldPlayInBackground: false, interruptionMode: 'doNotMix' });
      await recorder.prepareToRecordAsync();
      if (my !== run.current) return;
      recorder.record();
      setPhase('listening');
      const t0 = Date.now();
      timers.current.tick = setInterval(() => setLeft(Math.max(0, Math.ceil(SECONDS - (Date.now() - t0) / 1000))), 250);
      timers.current.stop = setTimeout(async () => {
        clearTimers();
        if (my !== run.current) return;
        setPhase('sending');
        let uri: string | null = null;
        try {
          await recorder.stop();
          uri = recorder.uri;
          if (!uri) throw new Error('kosong');
          const r = await uploadFile<{ found: boolean; title?: string; artist?: string; query?: string }>('/api/recognize', uri, 'audio/mp4');
          if (my !== run.current) return;
          await restore();
          if (r.found && r.query) { onFound({ title: r.title || '', artist: r.artist || '', query: r.query }); return; }
          fail(T('Lagu belum dikenali. Dekatkan HP ke sumber musik lalu coba lagi.'));
        } catch (e: any) {
          if (my !== run.current) return;
          await restore();
          const code = e?.code;
          fail(errText(e, T('Gagal mengenali lagu. Coba lagi.')), code !== 'RECOGNIZE_NOT_CONFIGURED' && code !== 'RECOGNIZE_OFF');
        } finally {
          try { if (uri) new File(uri).delete(); } catch { /* abaikan */ }
        }
      }, SECONDS * 1000);
    } catch (e: any) {
      if (my !== run.current) return;
      await restore();
      fail(errText(e, T('Mikrofon tidak bisa dipakai.')));
    }
  }, [recorder, restore, onFound]);

  // Buka panel: bila pernah setuju, langsung mendengarkan; selain itu tampilkan keterangan dulu
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setPhase('consent'); setMsg('');
    SecureStore.getItemAsync(CONSENT_KEY).then((v) => { if (alive && v === '1') start(); }).catch(() => {});
    return () => { alive = false; cancel(); };
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const agree = async () => { try { await SecureStore.setItemAsync(CONSENT_KEY, '1'); } catch { /* abaikan */ } start(); };
  const close = () => { cancel(); onClose(); };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View style={s.back}>
        <View style={s.card}>
          <Text style={s.title}>{T('Kenali lagu')}</Text>
          <View style={[s.orb, phase === 'listening' && { backgroundColor: C.accent }]}>
            {phase === 'sending' || phase === 'asking' ? <ActivityIndicator color="#fff" size="large" /> : <Ionicons name={phase === 'fail' ? 'refresh' : 'mic'} size={44} color="#fff" />}
          </View>
          <Text style={s.status}>
            {phase === 'consent' ? T('Dekatkan HP ke sumber musik. Rekaman ±10 detik dikirim ke server SoundWave untuk dikenali lewat layanan pengenal lagu (Shazam/AudD/ACRCloud) dan tidak disimpan.')
              : phase === 'asking' ? T('Meminta izin mikrofon…')
              : phase === 'listening' ? T('Mendengarkan… {n} dtk', { n: left })
              : phase === 'sending' ? T('Mengenali lagu…')
              : msg}
          </Text>
          {phase === 'listening' ? <View style={s.bar}><View style={[s.fill, { width: `${((SECONDS - left) / SECONDS) * 100}%` }]} /></View> : null}
          <View style={s.row}>
            {phase === 'consent' ? <Pressable style={[s.btn, { backgroundColor: C.accent }]} onPress={agree}><Text style={s.btnT}>{T('Mulai mendengarkan')}</Text></Pressable> : null}
            {phase === 'fail' && retryable ? <Pressable style={[s.btn, { backgroundColor: C.accent }]} onPress={start}><Text style={s.btnT}>{T('Coba lagi')}</Text></Pressable> : null}
            <Pressable style={[s.btn, { backgroundColor: C.surface2 }]} onPress={close}><Text style={[s.btnT, { color: C.text }]}>{T('Batal')}</Text></Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = themed(() => StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(0,0,0,.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 380, backgroundColor: C.surface, borderRadius: 24, padding: 22, alignItems: 'center', gap: 14, borderWidth: 1, borderColor: C.border },
  title: { color: C.text, fontSize: 18, fontWeight: '800' },
  orb: { width: 96, height: 96, borderRadius: 48, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  status: { color: C.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 },
  bar: { width: '80%', height: 6, borderRadius: 3, backgroundColor: C.surface2, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.accent },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' },
  btn: { paddingHorizontal: 18, paddingVertical: 11, borderRadius: 999 },
  btnT: { color: '#fff', fontWeight: '700' },
}));
