/**
 * Jembatan antara widget layar utama (Android) dan pemutar di dalam aplikasi.
 * - Saat aplikasi berjalan, `WidgetSync` mendaftarkan kontrol pemutar di sini → tombol widget langsung bekerja.
 * - Saat aplikasi belum berjalan, widget hanya menampilkan salinan terakhir (state.ts) dan membuka aplikasi.
 */
import type { WState } from './state';

export type WidgetCommand = 'toggle' | 'next' | 'prev' | 'shuffle' | 'play';
/** Tujuan tombol putar/jeda menurut ikon yang sedang terlihat di widget (bukan sekadar "balik"). */
export type WidgetTarget = 'play' | 'pause';

export type WidgetControls = {
  run: (cmd: WidgetCommand, id?: string, to?: WidgetTarget) => void;
  state: () => WState;
};

let controls: WidgetControls | null = null;
export const setWidgetControls = (c: WidgetControls | null) => { controls = c; };
export const getWidgetControls = () => controls;

/** Alamat deep link untuk membuka aplikasi sambil menjalankan perintah (dipakai saat aplikasi belum berjalan). */
export const widgetLink = (cmd: WidgetCommand | 'search' | 'listen', id?: string, to?: WidgetTarget) =>
  `soundwave://widget?cmd=${cmd}${id ? `&id=${encodeURIComponent(id)}` : ''}${to ? `&to=${to}` : ''}`;
