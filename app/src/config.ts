import Constants from 'expo-constants';
import { Platform } from 'react-native';

const GATEWAY_PORT = 8080;

// Expo replaces direct EXPO_PUBLIC_* references when bundling the app.
// Values are public configuration, never secrets. Set it to pin a specific
// gateway (e.g. production HTTPS); leave it empty during local development.
const configured = process.env.EXPO_PUBLIC_API_URL?.trim();

// In development, reuse the host the app loaded its JS bundle from. That is
// the Mac running Metro, so the same build works on simulators and on a phone
// on the same Wi-Fi, even when the Mac's LAN IP changes.
function devServerUrl(): string | undefined {
  if (!__DEV__) return undefined;
  const hostUri = Constants.expoConfig?.hostUri ?? Constants.expoGoConfig?.debuggerHost;
  const host = hostUri?.split(':')[0];
  if (!host) return undefined;
  const isLoopback = host === 'localhost' || host === '127.0.0.1';
  // The Android emulator reaches the Mac's loopback through 10.0.2.2.
  const resolved = isLoopback && Platform.OS === 'android' ? '10.0.2.2' : host;
  return `http://${resolved}:${GATEWAY_PORT}`;
}

const fallback =
  Platform.OS === 'android'
    ? `http://10.0.2.2:${GATEWAY_PORT}`
    : `http://localhost:${GATEWAY_PORT}`;

export const API_URL = (configured || devServerUrl() || fallback).replace(/\/+$/, '');
