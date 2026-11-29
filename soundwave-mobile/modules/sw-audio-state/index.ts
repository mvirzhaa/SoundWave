import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type Native = { isOtherAudioActive(): Promise<boolean> };
const native: Native | null = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('SwAudioState') : null;

/** true bila aplikasi lain sedang memutar audio; null bila tidak bisa diketahui (APK lama / bukan Android). */
export async function isOtherAudioActive(): Promise<boolean | null> {
  if (!native) return null;
  try { return await native.isOtherAudioActive(); } catch { return null; }
}
export const audioStateAvailable = Boolean(native);
