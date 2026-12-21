import { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  Fingerprint,
  History,
  Infinity as InfinityIcon,
  Info,
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  XCircle,
} from 'lucide-react';
import { getStoredLang, translateLicense, useLicenseI18n } from './i18n';

interface KeyStatus {
  hasKey: boolean;
  unlocked: boolean;
  publicKeyPem: string | null;
  createdAt: string | null;
  historyCount: number;
}

interface LicensePayload {
  v: number;
  licenseId: string;
  businessId: string;
  businessName: string;
  ownerName: string;
  deviceFingerprint: string;
  type: 'lifetime' | 'term';
  issuedAt: string;
  expiresAt: string | null;
}

interface HistoryEntry extends Omit<LicensePayload, 'v'> {
  licenseKey: string;
}

interface ValidateResult {
  valid: boolean;
  reason: string | null;
  deviceChecked: boolean;
  verifiedAgainst: string;
  payload: LicensePayload | null;
}

declare global {
  interface Window {
    licenseApi?: {
      invoke: (
        method: string,
        params?: Record<string, unknown>,
      ) => Promise<{ ok: true; data: never } | { ok: false; error: string }>;
    };
  }
}

/**
 * DA-052: main-process errors arrive as English strings (license-index.ts /
 * licensing.ts). Map every known message to natural Bengali for BN UI;
 * unknown messages pass through unchanged (never hide diagnostics).
 * Patterns cover the parameterised messages (dates, versions, methods).
 */
const BN_ERRORS: Array<[RegExp, string]> = [
  [/^Signing key is locked\. Unlock it first\.$/,
    'সাইনিং কী লক করা আছে। আগে আনলক করুন।'],
  [/^A signing key already exists\. Import replaces it only via the import flow with confirmation\.$/,
    'একটি সাইনিং কী ইতিমধ্যে আছে। বদলাতে হলে নিশ্চিতকরণসহ ইমপোর্ট ফ্লো ব্যবহার করুন।'],
  [/^A signing key already exists\. Confirm replacement to import a different key.*$/,
    'একটি সাইনিং কী ইতিমধ্যে আছে। অন্য কী ইমপোর্ট করতে বদলানোর বিষয়টি নিশ্চিত করুন — পুরনো কী দিয়ে সাইন করা লাইসেন্স আর ইস্যু করা যাবে না।'],
  [/^No signing key exists yet\. Create or import one first\.$/,
    'এখনো কোনো সাইনিং কী নেই। আগে তৈরি বা ইমপোর্ট করুন।'],
  [/^No signing key exists yet\.$/, 'এখনো কোনো সাইনিং কী নেই।'],
  [/^No public key available yet\.$/, 'এখনো কোনো পাবলিক কী নেই।'],
  [/^No license key to export\.$/, 'এক্সপোর্ট করার মতো লাইসেন্স কী নেই।'],
  [/^Device ID is not recognised\. Paste the full (?:MDEV1|ZDEV1)\..*$/,
    'ডিভাইস আইডি চেনা যাচ্ছে না। কাস্টমার অ্যাপে দেখানো পুরো MDEV1.… টোকেনটি (পুরনো ZDEV1.…-ও চলবে) (অথবা ৬৪ অক্ষরের ফিঙ্গারপ্রিন্ট) পেস্ট করুন — ছোট গ্রুপ করা ডিসপ্লে আইডি যথেষ্ট নয়।'],
  [/^Device ID is not recognised \(expected (?:MDEV1|ZDEV1)\..*$/,
    'ডিভাইস আইডি চেনা যাচ্ছে না (MDEV1.… টোকেন বা ৬৪ অক্ষরের ফিঙ্গারপ্রিন্ট দরকার)।'],
  [/^Passphrase must be at least 8 characters$/,
    'পাসফ্রেজ কমপক্ষে ৮ অক্ষরের হতে হবে।'],
  [/^Incorrect passphrase or corrupted key file$/,
    'পাসফ্রেজ ভুল, অথবা কী ফাইলটি নষ্ট।'],
  [/^Not a (?:MERQO|Zorvian) encrypted private key file$/,
    'এটি MERQO-এর এনক্রিপ্ট করা প্রাইভেট কী ফাইল নয়।'],
  [/^Unsupported encrypted key parameters$/,
    'এনক্রিপ্ট করা কী-এর প্যারামিটার সমর্থিত নয়।'],
  [/^(Private key|Decrypted key) is not Ed25519$/,
    'প্রাইভেট কীটি Ed25519 নয়।'],
  [/^businessId is required$/, 'বিজনেস আইডি আবশ্যক।'],
  [/^businessName is required$/, 'বিজনেসের নাম আবশ্যক।'],
  [/^ownerName is required$/, 'মালিকের নাম আবশ্যক।'],
  [/^deviceFingerprint must be a 64-character hex sha256 fingerprint$/,
    'ডিভাইস ফিঙ্গারপ্রিন্ট ৬৪ অক্ষরের হেক্স SHA-256 হতে হবে।'],
  [/^Term licenses require a valid expiresAt date$/,
    'মেয়াদি লাইসেন্সের জন্য সঠিক মেয়াদ শেষের তারিখ দরকার।'],
  [/^expiresAt must be in the future$/,
    'মেয়াদ শেষের তারিখ ভবিষ্যতের হতে হবে।'],
  [/^License key format is not recognised.*$/,
    'লাইসেন্স কী-এর ফরম্যাট চেনা যাচ্ছে না (MERQ1.<payload>.<signature> দরকার; পুরনো ZORV1.-ও চলবে)।'],
  [/^License payload is corrupted$/, 'লাইসেন্সের তথ্য নষ্ট হয়ে গেছে।'],
  [/^License payload is incomplete$/, 'লাইসেন্সের তথ্য অসম্পূর্ণ।'],
  [/^License signature has an invalid length$/,
    'লাইসেন্স সিগনেচারের দৈর্ঘ্য সঠিক নয়।'],
  [/^License signature is invalid.*$/,
    'লাইসেন্স সিগনেচার সঠিক নয় (কীটি ভেন্ডরের ইস্যু করা নয়, অথবা বদলানো হয়েছে)।'],
  [/^Unsupported license version: (.+)$/, 'লাইসেন্সের সংস্করণ সমর্থিত নয়: $1'],
  [/^License type is not recognised$/, 'লাইসেন্সের ধরন চেনা যাচ্ছে না।'],
  [/^Term license has no valid expiry date$/,
    'মেয়াদি লাইসেন্সে সঠিক মেয়াদ শেষের তারিখ নেই।'],
  [/^License expired on (.+)$/, 'লাইসেন্সের মেয়াদ শেষ হয়েছে: $1'],
  [/^This license was issued for a different device$/,
    'এই লাইসেন্সটি অন্য ডিভাইসের জন্য ইস্যু করা হয়েছে।'],
  [/^Invalid license key$/, 'লাইসেন্স কী সঠিক নয়।'],
  [/^Unknown method: (.+)$/, 'অজানা মেথড: $1'],
];
function localizeError(message: string): string {
  if (getStoredLang() !== 'bn') return message;
  for (const [pattern, bn] of BN_ERRORS) {
    if (pattern.test(message)) return message.replace(pattern, bn);
  }
  return message;
}

async function invoke<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  if (!window.licenseApi) {
    throw new Error(translateLicense(getStoredLang(), 'bridgeUnavailable'));
  }
  const res = await window.licenseApi.invoke(method, params);
  if (!res.ok) throw new Error(localizeError(res.error));
  return res.data as T;
}

type Tab = 'generate' | 'validate' | 'history' | 'keys';

/**
 * Brand mark: inline SVG identical to build/icon.svg — the official MERQO
 * Ascending Ribbon M (owner-selected Variant 3): segmented ribbon strokes
 * (centreline/width/emerald-teal-gold ramp from
 * docs/branding/merqo-mark.svg) scaled 0.78125 onto the deep-emerald tile.
 * Segment data is generated from the same geometry as scripts/make-icon.mjs;
 * do not hand-edit individual segments.
 */
const BRAND_SEGMENTS: Array<[string, string, number]> = [
  ["M 96.0 398.0 L 96.8 394.3", "rgb(176, 239, 227)", 19.4],
  ["M 96.8 394.3 L 97.6 389.8", "rgb(171, 236, 224)", 22.3],
  ["M 97.6 389.8 L 98.6 384.5", "rgb(166, 234, 221)", 25.3],
  ["M 98.6 384.5 L 99.6 378.7", "rgb(161, 231, 218)", 28.3],
  ["M 99.6 378.7 L 100.7 372.4 L 101.8 365.6", "rgb(156, 229, 216)", 31.3],
  ["M 101.8 365.6 L 103.1 358.4", "rgb(151, 226, 213)", 34.3],
  ["M 103.1 358.4 L 104.5 351.0", "rgb(146, 224, 210)", 37.4],
  ["M 104.5 351.0 L 106.0 343.4", "rgb(141, 222, 208)", 40.4],
  ["M 106.0 343.4 L 107.6 335.7", "rgb(136, 219, 205)", 43.5],
  ["M 107.6 335.7 L 109.3 327.9 L 111.2 320.3", "rgb(131, 217, 202)", 46.6],
  ["M 111.2 320.3 L 113.2 312.8", "rgb(126, 214, 199)", 49.7],
  ["M 113.2 312.8 L 115.3 305.5", "rgb(121, 212, 197)", 52.8],
  ["M 115.3 305.5 L 117.6 298.5", "rgb(116, 209, 194)", 55.9],
  ["M 117.6 298.5 L 120.0 292.0", "rgb(111, 207, 191)", 66.1],
  ["M 120.0 292.0 L 122.6 285.6 L 125.5 279.0", "rgb(106, 204, 188)", 66.2],
  ["M 125.5 279.0 L 128.5 272.3", "rgb(101, 202, 186)", 66.4],
  ["M 128.5 272.3 L 131.8 265.5", "rgb(96, 200, 183)", 66.5],
  ["M 131.8 265.5 L 135.1 258.6", "rgb(91, 197, 180)", 66.7],
  ["M 135.1 258.6 L 138.7 251.8 L 142.3 245.1", "rgb(86, 195, 178)", 66.8],
  ["M 142.3 245.1 L 146.0 238.5", "rgb(81, 192, 175)", 67.0],
  ["M 146.0 238.5 L 149.8 232.1", "rgb(76, 190, 172)", 67.1],
  ["M 149.8 232.1 L 153.6 225.8", "rgb(71, 187, 169)", 67.2],
  ["M 153.6 225.8 L 157.4 219.9", "rgb(66, 185, 167)", 67.4],
  ["M 157.4 219.9 L 161.2 214.3 L 165.0 209.0", "rgb(61, 182, 164)", 67.5],
  ["M 165.0 209.0 L 168.8 204.2", "rgb(56, 180, 161)", 67.7],
  ["M 168.8 204.2 L 172.4 199.8", "rgb(51, 177, 158)", 67.8],
  ["M 172.4 199.8 L 176.0 196.0", "rgb(46, 175, 156)", 67.9],
  ["M 176.0 196.0 L 179.5 192.5", "rgb(41, 172, 153)", 68.1],
  ["M 179.5 192.5 L 183.2 189.0 L 186.8 185.6", "rgb(36, 170, 150)", 68.2],
  ["M 186.8 185.6 L 190.5 182.5", "rgb(31, 168, 148)", 68.3],
  ["M 190.5 182.5 L 194.2 179.5", "rgb(26, 165, 145)", 68.4],
  ["M 194.2 179.5 L 198.0 176.9", "rgb(21, 163, 142)", 68.6],
  ["M 198.0 176.9 L 201.7 174.5 L 205.4 172.6", "rgb(16, 160, 139)", 68.7],
  ["M 205.4 172.6 L 209.0 171.2", "rgb(14, 158, 137)", 68.8],
  ["M 209.0 171.2 L 212.6 170.2", "rgb(14, 155, 134)", 68.9],
  ["M 212.6 170.2 L 216.1 169.8", "rgb(13, 153, 132)", 69.0],
  ["M 216.1 169.8 L 219.5 170.0", "rgb(13, 151, 130)", 69.1],
  ["M 219.5 170.0 L 222.9 170.9 L 226.1 172.4", "rgb(13, 148, 127)", 69.2],
  ["M 226.1 172.4 L 229.1 174.8", "rgb(12, 146, 125)", 69.3],
  ["M 229.1 174.8 L 232.0 178.0", "rgb(12, 143, 123)", 69.4],
  ["M 232.0 178.0 L 234.7 182.6", "rgb(12, 141, 120)", 69.5],
  ["M 234.7 182.6 L 237.2 189.1", "rgb(11, 139, 118)", 69.6],
  ["M 237.2 189.1 L 239.4 197.1 L 241.5 206.4", "rgb(11, 136, 116)", 69.7],
  ["M 241.5 206.4 L 243.5 216.7", "rgb(11, 134, 113)", 69.8],
  ["M 243.5 216.7 L 245.4 227.7", "rgb(11, 131, 111)", 69.8],
  ["M 245.4 227.7 L 247.2 239.0", "rgb(10, 129, 108)", 69.9],
  ["M 247.2 239.0 L 249.0 250.5", "rgb(10, 127, 106)", 70.0],
  ["M 249.0 250.5 L 250.8 261.8 L 252.6 272.6", "rgb(10, 124, 104)", 70.1],
  ["M 252.6 272.6 L 254.5 282.7", "rgb(9, 122, 101)", 70.1],
  ["M 254.5 282.7 L 256.5 291.8", "rgb(9, 120, 99)", 70.2],
  ["M 256.5 291.8 L 258.6 299.6", "rgb(9, 117, 97)", 70.3],
  ["M 258.6 299.6 L 260.8 305.7 L 263.3 309.9", "rgb(8, 115, 94)", 70.3],
  ["M 263.3 309.9 L 266.0 312.0", "rgb(8, 112, 92)", 70.4],
  ["M 266.0 312.0 L 268.9 311.9", "rgb(8, 110, 90)", 70.4],
  ["M 268.9 311.9 L 271.9 310.1", "rgb(7, 108, 87)", 70.5],
  ["M 271.9 310.1 L 275.0 306.7", "rgb(7, 105, 85)", 70.5],
  ["M 275.0 306.7 L 278.3 301.9 L 281.6 295.9", "rgb(7, 103, 82)", 70.5],
  ["M 281.6 295.9 L 285.0 288.9", "rgb(7, 100, 80)", 70.6],
  ["M 285.0 288.9 L 288.5 281.2", "rgb(6, 98, 78)", 70.6],
  ["M 288.5 281.2 L 292.1 272.8", "rgb(6, 96, 75)", 70.6],
  ["M 292.1 272.8 L 295.8 263.9", "rgb(6, 93, 73)", 70.7],
  ["M 295.8 263.9 L 299.4 254.8 L 303.2 245.7", "rgb(5, 91, 71)", 70.7],
  ["M 303.2 245.7 L 306.9 236.7", "rgb(5, 88, 68)", 70.7],
  ["M 306.9 236.7 L 310.7 228.1", "rgb(5, 86, 66)", 70.7],
  ["M 310.7 228.1 L 314.5 219.9", "rgb(4, 84, 64)", 70.7],
  ["M 314.5 219.9 L 318.2 212.5 L 322.0 206.0", "rgb(4, 81, 61)", 70.7],
  ["M 322.0 206.0 L 325.8 199.9", "rgb(6, 80, 59)", 70.7],
  ["M 325.8 199.9 L 329.8 193.5", "rgb(11, 81, 58)", 70.7],
  ["M 329.8 193.5 L 333.8 187.0", "rgb(16, 82, 57)", 70.7],
  ["M 333.8 187.0 L 338.0 180.4", "rgb(20, 83, 56)", 70.7],
  ["M 338.0 180.4 L 342.1 173.8 L 346.4 167.2", "rgb(25, 84, 55)", 70.7],
  ["M 346.4 167.2 L 350.6 160.7", "rgb(29, 85, 54)", 70.7],
  ["M 350.6 160.7 L 354.9 154.5", "rgb(34, 86, 52)", 70.6],
  ["M 354.9 154.5 L 359.1 148.5", "rgb(39, 87, 51)", 70.6],
  ["M 359.1 148.5 L 363.3 142.9", "rgb(43, 88, 50)", 70.6],
  ["M 363.3 142.9 L 367.4 137.6 L 371.4 132.9", "rgb(48, 89, 49)", 70.5],
  ["M 371.4 132.9 L 375.2 128.7", "rgb(52, 90, 48)", 70.5],
  ["M 375.2 128.7 L 379.0 125.1", "rgb(57, 91, 47)", 70.5],
  ["M 379.0 125.1 L 382.6 122.2", "rgb(62, 92, 45)", 70.4],
  ["M 382.6 122.2 L 386.0 120.0", "rgb(66, 93, 44)", 70.4],
  ["M 386.0 120.0 L 389.3 118.5 L 392.7 117.4", "rgb(71, 94, 43)", 70.3],
  ["M 392.7 117.4 L 396.0 116.7", "rgb(76, 95, 42)", 70.3],
  ["M 396.0 116.7 L 399.4 116.5", "rgb(80, 96, 41)", 70.2],
  ["M 399.4 116.5 L 402.6 116.8", "rgb(85, 97, 40)", 70.1],
  ["M 402.6 116.8 L 405.8 117.5 L 408.9 118.6", "rgb(89, 98, 38)", 70.1],
  ["M 408.9 118.6 L 411.9 120.2", "rgb(94, 99, 37)", 70.0],
  ["M 411.9 120.2 L 414.7 122.3", "rgb(99, 100, 36)", 69.9],
  ["M 414.7 122.3 L 417.3 124.9", "rgb(103, 101, 35)", 69.8],
  ["M 417.3 124.9 L 419.7 127.9", "rgb(108, 102, 34)", 69.8],
  ["M 419.7 127.9 L 422.0 131.3 L 423.9 135.3", "rgb(112, 103, 32)", 69.7],
  ["M 423.9 135.3 L 425.6 139.7", "rgb(117, 104, 31)", 69.6],
  ["M 425.6 139.7 L 427.0 144.6", "rgb(122, 105, 30)", 69.5],
  ["M 427.0 144.6 L 428.0 150.0", "rgb(126, 106, 29)", 69.4],
  ["M 428.0 150.0 L 428.6 156.4", "rgb(131, 107, 28)", 69.3],
  ["M 428.6 156.4 L 428.6 164.3 L 428.1 173.4", "rgb(136, 108, 27)", 69.2],
  ["M 428.1 173.4 L 427.2 183.5", "rgb(139, 110, 26)", 69.1],
  ["M 427.2 183.5 L 426.0 194.3", "rgb(142, 112, 27)", 69.0],
  ["M 426.0 194.3 L 424.6 205.7", "rgb(144, 114, 28)", 68.9],
  ["M 424.6 205.7 L 423.0 217.4 L 421.2 229.2", "rgb(146, 116, 29)", 68.8],
  ["M 421.2 229.2 L 419.5 240.9", "rgb(149, 118, 30)", 68.7],
  ["M 419.5 240.9 L 417.9 252.2", "rgb(151, 120, 31)", 68.6],
  ["M 417.9 252.2 L 416.4 263.0", "rgb(154, 122, 32)", 68.4],
  ["M 416.4 263.0 L 415.2 272.9", "rgb(156, 124, 33)", 68.3],
  ["M 415.2 272.9 L 414.2 281.8 L 413.6 289.4", "rgb(158, 126, 34)", 68.2],
  ["M 413.6 289.4 L 413.5 295.6", "rgb(161, 128, 35)", 68.1],
  ["M 413.5 295.6 L 414.0 300.0", "rgb(163, 131, 36)", 67.9],
  ["M 414.0 300.0 L 415.0 302.8", "rgb(166, 133, 37)", 67.8],
  ["M 415.0 302.8 L 416.3 304.4", "rgb(168, 135, 38)", 67.7],
  ["M 416.3 304.4 L 418.0 304.9 L 419.9 304.4", "rgb(170, 137, 39)", 67.5],
  ["M 419.9 304.4 L 422.2 302.9", "rgb(173, 139, 40)", 67.4],
  ["M 422.2 302.9 L 424.6 300.8", "rgb(175, 141, 41)", 67.2],
  ["M 424.6 300.8 L 427.2 297.9", "rgb(178, 143, 42)", 67.1],
  ["M 427.2 297.9 L 430.0 294.5", "rgb(180, 145, 43)", 67.0],
  ["M 430.0 294.5 L 432.9 290.7 L 435.8 286.6", "rgb(182, 147, 44)", 66.8],
  ["M 435.8 286.6 L 438.7 282.3", "rgb(185, 149, 45)", 66.7],
  ["M 438.7 282.3 L 441.6 277.9", "rgb(187, 151, 46)", 66.5],
  ["M 441.6 277.9 L 444.4 273.5", "rgb(190, 153, 47)", 66.4],
  ["M 444.4 273.5 L 447.1 269.4 L 449.6 265.5", "rgb(192, 155, 48)", 66.2],
  ["M 449.6 265.5 L 452.0 262.0", "rgb(194, 157, 49)", 66.1],
  ["M 452.0 262.0 L 454.3 258.5", "rgb(197, 159, 50)", 55.9],
  ["M 454.3 258.5 L 456.7 254.6", "rgb(199, 161, 51)", 52.8],
  ["M 456.7 254.6 L 459.1 250.4", "rgb(202, 163, 52)", 49.7],
  ["M 459.1 250.4 L 461.6 245.9 L 464.1 241.2", "rgb(204, 165, 53)", 46.6],
  ["M 464.1 241.2 L 466.5 236.4", "rgb(207, 168, 54)", 43.5],
  ["M 466.5 236.4 L 469.0 231.5", "rgb(209, 170, 55)", 40.4],
  ["M 469.0 231.5 L 471.4 226.6", "rgb(211, 172, 56)", 37.4],
  ["M 471.4 226.6 L 473.7 221.8", "rgb(214, 174, 57)", 34.3],
  ["M 473.7 221.8 L 475.9 217.1 L 478.0 212.7", "rgb(216, 176, 58)", 31.3],
  ["M 478.0 212.7 L 480.0 208.5", "rgb(219, 178, 59)", 28.3],
  ["M 480.0 208.5 L 481.8 204.7", "rgb(221, 180, 60)", 25.3],
  ["M 481.8 204.7 L 483.4 201.3", "rgb(223, 182, 61)", 22.3],
  ["M 483.4 201.3 L 484.8 198.4 L 486.0 196.0", "rgb(226, 184, 62)", 19.4]
];
function Logo({ size = 42 }: { size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo-mark"
      style={{ display: 'block', filter: 'drop-shadow(0 6px 14px rgba(0, 0, 0, 0.35))' }}>
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#064E3B" />
          <stop offset="1" stopColor="#032E22" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill={`url(#${uid}-bg)`} />
      <g transform="translate(27.9,62.3) scale(0.78125)">
        {BRAND_SEGMENTS.map(([d, stroke, width], i) => (
          <path key={i} d={d} fill="none" stroke={stroke} strokeWidth={width}
            strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </g>
    </svg>
  );
}

function StepHeading({
  step,
  done,
  icon,
  title,
  hint,
}: {
  step: number;
  done: boolean;
  icon: React.ReactNode;
  title: string;
  hint: string;
}) {
  return (
    <div className="step-head">
      <span className={done ? 'step-badge done' : 'step-badge'} aria-hidden="true">
        {done ? <Check size={16} strokeWidth={3} /> : step}
      </span>
      <div className="step-head-text">
        <h2>
          {icon} {title}
        </h2>
        <p>{hint}</p>
      </div>
    </div>
  );
}

function PasswordField({
  label,
  help,
  value,
  onChange,
  autoComplete,
  placeholder,
  onEnter,
  autoFocus,
}: {
  label: string;
  help?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  onEnter?: () => void;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { t } = useLicenseI18n();
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="password-wrap">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus={autoFocus}
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) onEnter();
          }}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t('common.hidePassphrase') : t('common.showPassphrase')}
          title={visible ? t('common.hidePassphrase') : t('common.showPassphrase')}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {help && <span className="field-help">{help}</span>}
    </div>
  );
}

function passphraseStrength(p: string): { score: number; labelKey: Parameters<ReturnType<typeof useLicenseI18n>['t']>[0] } {
  if (!p) return { score: 0, labelKey: 'strength.enter' };
  let score = 0;
  if (p.length >= 8) score += 1;
  if (p.length >= 12) score += 1;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score += 1;
  if (/\d/.test(p)) score += 1;
  if (/[^A-Za-z0-9]/.test(p)) score += 1;
  const labels = ['strength.tooWeak', 'strength.weak', 'strength.fair', 'strength.good', 'strength.strong', 'strength.excellent'] as const;
  return { score, labelKey: labels[score] };
}

function MetaGrid({ items }: { items: Array<{ label: string; value: string; mono?: boolean }> }) {
  return (
    <dl className="meta">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono ? 'mono' : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}


/** Plain-text license file (.txt) — human-readable header + the key. The
 *  main app's activation import extracts the MERQ1./ZORV1. key from this
 *  text, so customers can paste or import the whole file. */
function licenseTextFile(licenseKey: string, p: Omit<LicensePayload, 'v'>): { filename: string; text: string } {
  const safe = p.businessName.replace(/[^\w-]+/g, '_').slice(0, 40) || 'business';
  const lines = [
    'MERQO e-Commerce Suite — License',
    'A Product Of MERQO Online.',
    '',
    `Business: ${p.businessName}`,
    `Owner: ${p.ownerName}`,
    `Business ID: ${p.businessId}`,
    `License ID: ${p.licenseId}`,
    `Type: ${p.type === 'lifetime' ? 'Lifetime' : `Term (expires ${p.expiresAt?.slice(0, 10) ?? ''})`}`,
    `Issued: ${p.issuedAt.slice(0, 10)}`,
    `Device fingerprint: ${p.deviceFingerprint}`,
    '',
    'License key:',
    licenseKey,
    '',
    'Paste this key (or import this file) on the MERQO activation screen.',
    'Support: MERQO Online · Owner: Shohan Khan · merqoonline@gmail.com',
    '',
  ];
  return { filename: `MERQO-license-${safe}.txt`, text: lines.join('\n') };
}

function downloadLicenseText(licenseKey: string, p: Omit<LicensePayload, 'v'>): string {
  const { filename, text } = licenseTextFile(licenseKey, p);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

/** Extract a MERQ1./legacy ZORV1. key from imported file text, if present. */
function extractLicenseKeyFromText(text: string): string | null {
  const m = text.match(/(?:MERQ1|ZORV1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  return m ? m[0] : null;
}

export default function App() {
  const { lang, setLang, t } = useLicenseI18n();
  const [tab, setTab] = useState<Tab>('generate');
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Generate form
  const [deviceId, setDeviceId] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [type, setType] = useState<'lifetime' | 'term'>('lifetime');
  const [expiresAt, setExpiresAt] = useState('');
  const [generated, setGenerated] = useState<{ licenseKey: string; payload: LicensePayload } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Validate
  const [validateKey, setValidateKey] = useState('');
  const [validateDevice, setValidateDevice] = useState('');
  const [validateResult, setValidateResult] = useState<ValidateResult | null>(null);

  // History
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Keys
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<KeyStatus>('key.status');
      setStatus(s);
      const h = await invoke<{ entries: HistoryEntry[] }>('history.list');
      setHistory(h.entries);
      if (!s.hasKey) setTab('keys');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(fn: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError(t('copyFailed'));
    }
  }

  const unlocked = status?.unlocked ?? false;

  // Inline validation (display + button state only; the main process still
  // validates everything authoritatively on submit).
  const deviceTrimmed = deviceId.trim();
  const deviceLooksValid =
    (deviceTrimmed.startsWith('MDEV1.') || deviceTrimmed.startsWith('ZDEV1.')) && deviceTrimmed.length > 12;
  const businessReady = businessName.trim() !== '' && ownerName.trim() !== '' && businessId.trim() !== '';
  const expiryReady =
    type === 'lifetime' || (expiresAt !== '' && new Date(`${expiresAt}T23:59:59`) > new Date());
  const canGenerate = unlocked && deviceLooksValid && businessReady && expiryReady && !busy;
  const strength = passphraseStrength(passphrase);
  const filteredHistory = history.filter((h) =>
    `${h.businessName} ${h.ownerName} ${h.businessId}`
      .toLowerCase()
      .includes(historySearch.toLowerCase()),
  );

  const navItems: Array<{ id: Tab; label: string; sub: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'generate', label: t('nav.generate'), sub: t('nav.generateSub'), icon: <Sparkles size={18} /> },
    { id: 'validate', label: t('nav.validate'), sub: t('nav.validateSub'), icon: <BadgeCheck size={18} /> },
    {
      id: 'history',
      label: t('nav.history'),
      sub: t('nav.historySub'),
      icon: <History size={18} />,
      badge: history.length > 0 ? history.length : undefined,
    },
    { id: 'keys', label: t('nav.keys'), sub: t('nav.keysSub'), icon: <KeyRound size={18} /> },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">Merqo <strong>ES</strong></div>
            <div className="brand-sub">{t('app.tagline')}</div>
            <div className="brand-tool">{t('app.title')}</div>
          </div>
        </div>

        <div className="vendor-chip">
          <ShieldAlert size={14} /> {t('app.vendorOnly')}
        </div>

        <div className="lang-switch" role="group" aria-label={t('app.language')}>
          <button type="button" className={lang === 'en' ? 'active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
          <button type="button" className={lang === 'bn' ? 'active' : ''} aria-pressed={lang === 'bn'} onClick={() => setLang('bn')}>বাংলা</button>
        </div>

        <nav aria-label={t('app.title')}>
          {navItems.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? 'nav active' : 'nav'}
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              <span className="nav-icon">{item.icon}</span>
              <span className="nav-text">
                <span className="nav-label">{item.label}</span>
                <span className="nav-sub">{item.sub}</span>
              </span>
              {item.badge !== undefined && <span className="badge">{item.badge}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-panel">
          <div className="sidebar-panel-title">{t('side.atGlance')}</div>
          <div className="glance-row">
            <span>{t('side.licensesIssued')}</span>
            <strong>{history.length}</strong>
          </div>
          <div className="glance-row">
            <span>{t('side.businesses')}</span>
            <strong>{new Set(history.map((h) => h.businessId)).size}</strong>
          </div>
          <div className="glance-row">
            <span>{t('side.signingKey')}</span>
            <strong>{status === null ? '…' : !status.hasKey ? t('side.notCreated') : unlocked ? t('side.unlocked') : t('side.locked')}</strong>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">{t('side.issuingFlow')}</div>
            <ol>
              <li>{t('side.flow1')}</li>
              <li>{t('side.flow2')}</li>
              <li>{t('side.flow3')}</li>
            </ol>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">{t('side.securityReminders')}</div>
            <ol className="sidebar-reminders">
              <li>{t('side.remind1')}</li>
              <li>{t('side.remind2')}</li>
              <li>{t('side.remind3')}</li>
            </ol>
          </div>
        </div>

        <div className="sidebar-foot">
          <div className={unlocked ? 'key-card unlocked' : 'key-card'}>
            <span className="key-dot" aria-hidden="true" />
            <div>
              <div className="key-state">
                {unlocked ? <Unlock size={14} /> : <Lock size={14} />}
                {status === null
                  ? t('side.checkingKey')
                  : !status.hasKey
                    ? t('side.noKeyYet')
                    : unlocked
                      ? t('side.keyUnlocked')
                      : t('side.keyLocked')}
              </div>
              <div className="key-state-sub">
                {status === null
                  ? t('side.readingStore')
                  : !status.hasKey
                    ? t('side.createToStart')
                    : unlocked
                      ? t('side.readyToSign')
                      : t('side.unlockToSign')}
              </div>
            </div>
          </div>
          <p>{t('side.neverDistribute')}</p>
          <p className="foot-dim">{t('app.productOf')}</p>
          <p className="foot-dim">{t('app.ownerLine')}</p>
        </div>
      </aside>

      <main className="content">
        <div className="content-inner">
          {error && (
            <div className="alert error" role="alert">
              <XCircle size={18} />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="alert success" role="status">
              <CheckCircle2 size={18} />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'generate' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('gen.eyebrow')}</p>
                <h1>{t('gen.title')}</h1>
                <p>{t('gen.intro')}</p>
              </header>

              {!unlocked && (
                <div className="alert warn">
                  <AlertTriangle size={18} />
                  <span>
                    {t('gen.lockedWarnBefore')} <strong>{t('nav.keys')}</strong>{' '}
                    {status?.hasKey ? t('gen.lockedWarnUnlock') : t('gen.lockedWarnCreate')}
                    <button className="alert-link" onClick={() => setTab('keys')}>
                      {t('common.openSigningKey')}
                    </button>
                  </span>
                </div>
              )}

              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <StepHeading
                  step={1}
                  done={deviceLooksValid}
                  icon={<Monitor size={18} />}
                  title={t('gen.step1Title')}
                  hint={t('gen.step1Hint')}
                />
                <div className="field">
                  <span className="field-label">
                    {t('gen.deviceId')} <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={3}
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    placeholder="MDEV1.…"
                    spellCheck={false}
                    aria-invalid={deviceTrimmed !== '' && !deviceLooksValid}
                  />
                  {deviceTrimmed === '' ? (
                    <span className="field-help">{t('gen.deviceHelpEmpty')}</span>
                  ) : deviceLooksValid ? (
                    <span className="field-help ok">
                      <Check size={14} /> {t('gen.deviceHelpOk')}
                    </span>
                  ) : (
                    <span className="field-help bad">
                      <AlertTriangle size={14} /> {t('gen.deviceHelpBad')}
                    </span>
                  )}
                </div>
              </section>

              <section className="card">
                <StepHeading
                  step={2}
                  done={businessReady && expiryReady}
                  icon={<Building2 size={18} />}
                  title={t('gen.step2Title')}
                  hint={t('gen.step2Hint')}
                />

                {history.length > 0 && (
                  <div className="field">
                    <span className="field-label">{t('gen.existingBusiness')}</span>
                    <select
                      value=""
                      onChange={(e) => {
                        const entry = history.find((h) => h.businessId === e.target.value);
                        if (entry) {
                          setBusinessId(entry.businessId);
                          setBusinessName(entry.businessName);
                          setOwnerName(entry.ownerName);
                        }
                      }}
                    >
                      <option value="">{t('gen.reuseBusiness')}</option>
                      {[...new Map(history.map((h) => [h.businessId, h])).values()].map((h) => (
                        <option key={h.businessId} value={h.businessId}>
                          {h.businessName} — {h.ownerName}
                        </option>
                      ))}
                    </select>
                    <span className="field-help">{t('gen.reuseHelp')}</span>
                  </div>
                )}

                <div className="grid2">
                  <label className="field">
                    <span className="field-label">
                      {t('gen.businessName')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder={t('gen.businessNamePh')}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      {t('gen.ownerName')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder={t('gen.ownerNamePh')}
                    />
                  </label>
                </div>

                <div className="field">
                  <span className="field-label">
                    {t('common.businessId')} <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <div className="inline">
                    <input
                      className="mono-input"
                      value={businessId}
                      onChange={(e) => setBusinessId(e.target.value)}
                      placeholder={t('gen.businessIdPh')}
                      spellCheck={false}
                    />
                    <button
                      className="btn ghost"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ businessId: string }>('business.newId');
                          setBusinessId(r.businessId);
                        })
                      }
                    >
                      <RefreshCw size={16} /> {t('gen.newId')}
                    </button>
                  </div>
                  <span className="field-help">{t('gen.businessIdHelp')}</span>
                </div>

                <div className="field">
                  <span className="field-label">{t('gen.licenseType')}</span>
                  <div className="segmented" role="radiogroup" aria-label={t('gen.licenseType')}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'lifetime'}
                      className={type === 'lifetime' ? 'segment active' : 'segment'}
                      onClick={() => setType('lifetime')}
                    >
                      <InfinityIcon size={18} />
                      <span>
                        <strong>{t('type.lifetime')}</strong>
                        <small>{t('gen.lifetimeSub')}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'term'}
                      className={type === 'term' ? 'segment active' : 'segment'}
                      onClick={() => setType('term')}
                    >
                      <CalendarDays size={18} />
                      <span>
                        <strong>{t('type.term')}</strong>
                        <small>{t('gen.termSub')}</small>
                      </span>
                    </button>
                  </div>
                </div>

                {type === 'term' && (
                  <label className="field field-narrow">
                    <span className="field-label">
                      {t('gen.expiryDate')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      aria-invalid={expiresAt !== '' && !expiryReady}
                    />
                    {expiresAt !== '' && !expiryReady ? (
                      <span className="field-help bad">
                        <AlertTriangle size={14} /> {t('gen.expiryBad')}
                      </span>
                    ) : (
                      <span className="field-help">{t('gen.expiryHelp')}</span>
                    )}
                  </label>
                )}
              </section>

              <section className="card issue-card">
                <StepHeading
                  step={3}
                  done={generated !== null}
                  icon={<FileKey2 size={18} />}
                  title={t('gen.step3Title')}
                  hint={t('gen.step3Hint')}
                />
                <button
                  className="btn primary btn-large"
                  disabled={!canGenerate}
                  onClick={() =>
                    run(async () => {
                      const r = await invoke<{ licenseKey: string; payload: LicensePayload }>(
                        'license.generate',
                        { deviceId, businessName, ownerName, businessId, type, expiresAt },
                      );
                      setGenerated(r);
                      await refresh();
                    }, t('gen.generatedNotice'))
                  }
                >
                  <FileKey2 size={18} /> {busy ? t('gen.signing') : t('gen.generateSigned')}
                </button>
                {!canGenerate && !busy && (
                  <p className="field-help">
                    {!unlocked
                      ? t('gen.blockedUnlock')
                      : !deviceLooksValid
                        ? t('gen.blockedDevice')
                        : !businessReady
                          ? t('gen.blockedBusiness')
                          : t('gen.blockedExpiry')}
                  </p>
                )}
              </section>

              {generated && (
                <section className="card result ok">
                  <div className="result-head">
                    <span className="result-icon">
                      <ShieldCheck size={20} />
                    </span>
                    <div>
                      <h2>{t('gen.issuedFor', { name: generated.payload.businessName })}</h2>
                      <p>{t('gen.issuedHelp')}</p>
                    </div>
                    <span className="pill pill-ok">
                      {t(generated.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}
                    </span>
                  </div>
                  <MetaGrid
                    items={[
                      { label: t('common.licenseId'), value: generated.payload.licenseId, mono: true },
                      { label: t('common.businessId'), value: generated.payload.businessId, mono: true },
                      {
                        label: t('common.type'),
                        value: `${t(generated.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}${generated.payload.expiresAt ? ` — ${t('type.expires', { date: generated.payload.expiresAt.slice(0, 10) })}` : ''}`,
                      },
                      {
                        label: t('common.device'),
                        value: `${generated.payload.deviceFingerprint.slice(0, 16)}…`,
                        mono: true,
                      },
                    ]}
                  />
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>{t('gen.licenseKey')}</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(generated.licenseKey, 'license')}
                      >
                        {copied === 'license' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'license' ? t('common.copied') : t('common.copy')}
                      </button>
                    </div>
                    <textarea rows={5} readOnly value={generated.licenseKey} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(generated.licenseKey, 'license')}
                    >
                      {copied === 'license' ? <Check size={16} /> : <Copy size={16} />}
                      {copied === 'license' ? t('common.copiedClipboard') : t('gen.copyKey')}
                    </button>
                    <button
                      className="btn"
                      onClick={() =>
                        setNotice(
                          t('gen.exportedTxt', {
                            name: downloadLicenseText(generated.licenseKey, generated.payload),
                          }),
                        )
                      }
                    >
                      <Download size={16} /> {t('gen.exportTxt')}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ cancelled: boolean; path?: string }>(
                            'license.export',
                            { licenseKey: generated.licenseKey },
                          );
                          if (!r.cancelled) setNotice(t('gen.exportedTo', { path: r.path ?? '' }));
                        })
                      }
                    >
                      <Download size={16} /> {t('gen.exportLegacy')}
                    </button>
                  </div>
                </section>
              )}
                </div>

                <aside className="layout-rail">
                  <section className="card rail-card summary-card">
                    <div className="rail-head">
                      <FileKey2 size={16} />
                      <h2>{t('gen.summary')}</h2>
                    </div>
                    <dl className="summary-list">
                      <div>
                        <dt>{t('common.device')}</dt>
                        <dd className="mono">
                          {deviceTrimmed ? `${deviceTrimmed.slice(0, 22)}…` : t('gen.notPastedYet')}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('common.business')}</dt>
                        <dd>{businessName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('common.owner')}</dt>
                        <dd>{ownerName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('common.businessId')}</dt>
                        <dd className="mono" style={{ overflowWrap: 'anywhere' }}>{businessId.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('gen.plan')}</dt>
                        <dd>
                          {type === 'lifetime'
                            ? t('gen.planLifetime')
                            : expiresAt
                              ? t('gen.planTermExpires', { date: expiresAt })
                              : t('gen.planTermPick')}
                        </dd>
                      </div>
                    </dl>
                    <ul className="readiness">
                      <li className={unlocked ? 'done' : ''}>
                        {unlocked ? <Check size={14} /> : <Lock size={14} />} {t('gen.readyKey')}
                      </li>
                      <li className={deviceLooksValid ? 'done' : ''}>
                        {deviceLooksValid ? <Check size={14} /> : <Monitor size={14} />} {t('gen.readyDevice')}
                      </li>
                      <li className={businessReady ? 'done' : ''}>
                        {businessReady ? <Check size={14} /> : <Building2 size={14} />} {t('gen.readyBusiness')}
                      </li>
                      <li className={expiryReady ? 'done' : ''}>
                        {expiryReady ? <Check size={14} /> : <CalendarDays size={14} />} {t('gen.readyPlan')}
                      </li>
                    </ul>
                  </section>

                  <section className="card rail-card">
                    <div className="rail-head">
                      <History size={16} />
                      <h2>{t('gen.recent')}</h2>
                      {history.length > 0 && (
                        <button className="rail-link" onClick={() => setTab('history')}>
                          {t('gen.viewAll')}
                        </button>
                      )}
                    </div>
                    {history.length === 0 ? (
                      <p className="dim">{t('gen.recentEmpty')}</p>
                    ) : (
                      <ul className="recent-list">
                        {history.slice(0, 5).map((h) => (
                          <li key={h.licenseId}>
                            <div className="recent-text">
                              <strong>{h.businessName}</strong>
                              <span>
                                {t(h.type === 'lifetime' ? 'type.lifetime' : 'type.term')} · {h.issuedAt.slice(0, 10)}
                              </span>
                            </div>
                            <button
                              className="icon-btn"
                              title={t('gen.copyKey')}
                              aria-label={t('gen.copyKeyFor', { name: h.businessName })}
                              onClick={() => copyText(h.licenseKey, h.licenseId)}
                            >
                              {copied === h.licenseId ? <Check size={16} /> : <Copy size={16} />}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="card rail-card help-card">
                    <div className="rail-head">
                      <Info size={16} />
                      <h2>{t('gen.goodToKnow')}</h2>
                    </div>
                    <ul className="help-list">
                      <li>{t('gen.know1')}</li>
                      <li>{t('gen.know2')}</li>
                      <li>{t('gen.know3')}</li>
                      <li>{t('gen.know4')}</li>
                    </ul>
                  </section>
                </aside>
              </div>
            </>
          )}

          {tab === 'validate' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('val.eyebrow')}</p>
                <h1>{t('val.title')}</h1>
                <p>{status?.publicKeyPem ? t('val.introOwn') : t('val.introDev')}</p>
              </header>
              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <div className="field">
                  <span className="field-label">
                    {t('gen.licenseKey')} <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={5}
                    value={validateKey}
                    onChange={(e) => setValidateKey(e.target.value)}
                    placeholder="MERQ1.…"
                    spellCheck={false}
                    aria-invalid={validateKey.trim() !== '' && !(validateKey.trim().startsWith('MERQ1.') || validateKey.trim().startsWith('ZORV1.'))}
                  />
                  {validateKey.trim() !== '' && !(validateKey.trim().startsWith('MERQ1.') || validateKey.trim().startsWith('ZORV1.')) && (
                    <span className="field-help bad">
                      <AlertTriangle size={14} /> {t('val.keyBad')}
                    </span>
                  )}
                </div>
                <div className="field">
                  <label className="btn file-import">
                    <Upload size={16} /> {t('val.importFile')}
                    <input
                      type="file"
                      accept=".txt,.merqlicense,.zorvlicense,.lic,text/plain"
                      hidden
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        const text = await file.text();
                        const key = extractLicenseKeyFromText(text);
                        if (key) {
                          setValidateKey(key);
                          setValidateResult(null);
                          setNotice(t('val.imported', { name: file.name }));
                        } else {
                          setError(t('val.importBad', { name: file.name }));
                        }
                      }}
                    />
                  </label>
                  <span className="field-help">{t('val.importHelp')}</span>
                </div>
                <div className="field">
                  <span className="field-label">
                    {t('gen.deviceId')} <span className="optional">{t('common.optional')}</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={2}
                    value={validateDevice}
                    onChange={(e) => setValidateDevice(e.target.value)}
                    placeholder="MDEV1.…"
                    spellCheck={false}
                  />
                  <span className="field-help">{t('val.deviceHelp')}</span>
                </div>
                <button
                  className="btn primary btn-large"
                  disabled={busy || !validateKey.trim()}
                  onClick={() =>
                    run(async () => {
                      setValidateResult(
                        await invoke<ValidateResult>('license.validate', {
                          licenseKey: validateKey,
                          deviceId: validateDevice,
                        }),
                      );
                    })
                  }
                >
                  <BadgeCheck size={18} /> {busy ? t('val.validating') : t('val.validate')}
                </button>
              </section>

              {validateResult && (
                <section className={`card result ${validateResult.valid ? 'ok' : 'bad'}`}>
                  <div className="result-head">
                    <span className={validateResult.valid ? 'result-icon' : 'result-icon bad'}>
                      {validateResult.valid ? <ShieldCheck size={20} /> : <ShieldX size={20} />}
                    </span>
                    <div>
                      <h2>{validateResult.valid ? t('val.valid') : t('val.invalid')}</h2>
                      <p>
                        {validateResult.valid ? t('val.validHelp') : t('val.invalidHelp')}
                      </p>
                    </div>
                    <span className={validateResult.valid ? 'pill pill-ok' : 'pill pill-bad'}>
                      {validateResult.valid ? t('val.pillValid') : t('val.pillInvalid')}
                    </span>
                  </div>
                  {validateResult.reason && (
                    <div className={validateResult.valid ? 'alert success' : 'alert error'}>
                      {validateResult.valid ? <Info size={16} /> : <AlertTriangle size={16} />}
                      <span>{localizeError(validateResult.reason)}</span>
                    </div>
                  )}
                  <p className="dim">
                    {t('val.verifiedAgainst')}{' '}
                    {validateResult.verifiedAgainst === 'generator-key'
                      ? t('val.againstOwn')
                      : t('val.againstDev')}
                    {' · '}{t('val.deviceCheck')} {validateResult.deviceChecked ? t('val.performed') : t('val.skipped')}
                  </p>
                  {validateResult.payload && (
                    <MetaGrid
                      items={[
                        {
                          label: t('common.business'),
                          value: `${validateResult.payload.businessName} (${validateResult.payload.ownerName})`,
                        },
                        { label: t('common.businessId'), value: validateResult.payload.businessId, mono: true },
                        { label: t('common.licenseId'), value: validateResult.payload.licenseId, mono: true },
                        {
                          label: t('common.type'),
                          value: `${t(validateResult.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}${validateResult.payload.expiresAt ? ` — ${t('type.expires', { date: validateResult.payload.expiresAt.slice(0, 10) })}` : ''}`,
                        },
                        { label: t('common.issued'), value: validateResult.payload.issuedAt.slice(0, 10) },
                        {
                          label: t('common.device'),
                          value: `${validateResult.payload.deviceFingerprint.slice(0, 16)}…`,
                          mono: true,
                        },
                      ]}
                    />
                  )}
                </section>
              )}
                </div>
                <aside className="layout-rail">
                  {!validateResult && (
                    <section className="card rail-card help-card">
                      <div className="rail-head">
                        <BadgeCheck size={16} />
                        <h2>{t('val.whatChecked')}</h2>
                      </div>
                      <ul className="help-list">
                        <li><strong>{t('val.checkSigTitle')}</strong> {t('val.checkSig')}</li>
                        <li><strong>{t('val.checkExpTitle')}</strong> {t('val.checkExp')}</li>
                        <li><strong>{t('val.checkDevTitle')}</strong> {t('val.checkDev')}</li>
                      </ul>
                      <p className="dim">{t('val.useWhen')}</p>
                    </section>
                  )}
                  <section className="card rail-card">
                    <div className="rail-head">
                      <KeyRound size={16} />
                      <h2>{t('val.verifiedAgainstTitle')}</h2>
                    </div>
                    <p className="dim">
                      {status?.publicKeyPem ? t('val.againstOwnHelp') : t('val.againstDevHelp')}
                    </p>
                    {!status?.publicKeyPem && (
                      <button className="btn" onClick={() => setTab('keys')}>
                        <KeyRound size={16} /> {t('common.openSigningKey')}
                      </button>
                    )}
                  </section>
                </aside>
              </div>
            </>
          )}

          {tab === 'history' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('hist.eyebrow')}</p>
                <h1>{t('hist.title')}</h1>
                <p>{t('hist.intro')}</p>
              </header>
              <div className="stat-strip">
                <div className="stat">
                  <span className="stat-value">{history.length}</span>
                  <span className="stat-label">{t('side.licensesIssued')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{new Set(history.map((h) => h.businessId)).size}</span>
                  <span className="stat-label">{t('side.businesses')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'lifetime').length}</span>
                  <span className="stat-label">{t('type.lifetime')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'term').length}</span>
                  <span className="stat-label">{t('type.term')}</span>
                </div>
              </div>
              <section className="card">
                <div className="search-wrap">
                  <Search size={16} />
                  <input
                    className="search"
                    placeholder={t('hist.searchPh')}
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    aria-label={t('hist.searchLabel')}
                  />
                  {history.length > 0 && (
                    <span className="search-count">
                      {t('hist.of', { shown: filteredHistory.length, total: history.length })}
                    </span>
                  )}
                </div>

                {history.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <History size={24} />
                    </span>
                    <h2>{t('hist.emptyTitle')}</h2>
                    <p>{t('hist.emptyHelp')}</p>
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={16} /> {t('hist.generateFirst')}
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <Search size={24} />
                    </span>
                    <h2>{t('hist.noMatches', { query: historySearch })}</h2>
                    <p>{t('hist.noMatchesHelp')}</p>
                    <button className="btn" onClick={() => setHistorySearch('')}>
                      {t('hist.clearSearch')}
                    </button>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('common.business')}</th>
                          <th>{t('common.type')}</th>
                          <th>{t('common.issued')}</th>
                          <th>{t('common.device')}</th>
                          <th aria-label={t('common.actions')} />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredHistory.map((h) => (
                          <tr key={h.licenseId}>
                            <td style={{ maxWidth: 340, overflowWrap: 'anywhere' }}>
                              <strong>{h.businessName}</strong>
                              <div className="dim">
                                {h.ownerName} · <span className="mono">{h.businessId.slice(0, 18)}…</span>
                              </div>
                            </td>
                            <td>
                              <span className={h.type === 'lifetime' ? 'pill pill-gold' : 'pill'}>
                                {t(h.type === 'lifetime' ? 'type.lifetime' : 'type.term')}
                                {h.expiresAt ? ` → ${h.expiresAt.slice(0, 10)}` : ''}
                              </span>
                            </td>
                            <td>{h.issuedAt.slice(0, 10)}</td>
                            <td className="mono">{h.deviceFingerprint.slice(0, 10)}…</td>
                            <td className="actions">
                              {confirmDeleteId === h.licenseId ? (
                                <span className="confirm-delete">
                                  <span>{t('hist.removeRecord')}</span>
                                  <button
                                    className="btn btn-small btn-danger"
                                    disabled={busy}
                                    onClick={() =>
                                      run(async () => {
                                        const r = await invoke<{ entries: HistoryEntry[] }>(
                                          'history.delete',
                                          { licenseId: h.licenseId },
                                        );
                                        setHistory(r.entries);
                                        setConfirmDeleteId(null);
                                      }, t('hist.removedNotice'))
                                    }
                                  >
                                    {t('hist.remove')}
                                  </button>
                                  <button
                                    className="btn btn-small"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    {t('hist.keep')}
                                  </button>
                                </span>
                              ) : (
                                <>
                                  <button
                                    className="icon-btn"
                                    title={t('gen.copyKey')}
                                    aria-label={t('gen.copyKeyFor', { name: h.businessName })}
                                    onClick={() => copyText(h.licenseKey, h.licenseId)}
                                  >
                                    {copied === h.licenseId ? <Check size={16} /> : <Copy size={16} />}
                                  </button>
                                  <button
                                    className="icon-btn"
                                    title={t('hist.exportTitle')}
                                    aria-label={t('hist.exportFor', { name: h.businessName })}
                                    disabled={busy}
                                    onClick={() =>
                                        setNotice(
                                          t('gen.exportedTxt', {
                                            name: downloadLicenseText(h.licenseKey, h),
                                          }),
                                        )
                                      }
                                  >
                                    <Download size={16} />
                                  </button>
                                  <button
                                    className="icon-btn danger"
                                    title={t('hist.removeTitle')}
                                    aria-label={t('hist.removeFor', { name: h.businessName })}
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(h.licenseId)}
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {history.length > 0 && (
                  <p className="field-help">
                    <Info size={14} /> {t('hist.removeWarn')}
                  </p>
                )}
              </section>
            </>
          )}

          {tab === 'keys' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('keys.eyebrow')}</p>
                <h1>{t('keys.title')}</h1>
                <p>{t('keys.intro')}</p>
              </header>

              <div className="keys-grid">
              {status && !status.hasKey && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <KeyRound size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.firstRunTitle')}</h2>
                      <p>{t('keys.firstRunHelp')}</p>
                    </div>
                  </div>
                  <div className="grid2">
                    <div>
                      <PasswordField
                        label={t('keys.passphrase')}
                        value={passphrase}
                        onChange={setPassphrase}
                        autoComplete="new-password"
                        placeholder={t('keys.passphrasePh')}
                      />
                      <div className="strength" aria-live="polite">
                        <div className="strength-bars">
                          {[1, 2, 3, 4, 5].map((i) => (
                            <span
                              key={i}
                              className={
                                strength.score >= i ? `bar filled level-${strength.score}` : 'bar'
                              }
                            />
                          ))}
                        </div>
                        <span className="strength-label">
                          {passphrase
                            ? `${t(strength.labelKey)}${passphrase.length < 8 ? ` ${t('strength.atLeast8')}` : ''}`
                            : t('strength.hint')}
                        </span>
                      </div>
                    </div>
                    <PasswordField
                      label={t('keys.confirmPassphrase')}
                      value={confirmPassphrase}
                      onChange={setConfirmPassphrase}
                      autoComplete="new-password"
                      placeholder={t('keys.confirmPh')}
                      help={
                        confirmPassphrase === ''
                          ? t('keys.confirmHelpEmpty')
                          : confirmPassphrase === passphrase
                            ? t('keys.confirmMatch')
                            : t('keys.confirmNoMatch')
                      }
                    />
                  </div>
                  <div className="alert warn">
                    <AlertTriangle size={18} />
                    <span>{t('keys.writeDown')}</span>
                  </div>
                  <button
                    className="btn primary btn-large"
                    disabled={busy || passphrase.length < 8 || passphrase !== confirmPassphrase}
                    onClick={() =>
                      run(async () => {
                        if (passphrase !== confirmPassphrase)
                          throw new Error(t('keys.passNoMatchError'));
                        setStatus(await invoke<KeyStatus>('key.create', { passphrase }));
                        setPassphrase('');
                        setConfirmPassphrase('');
                        await refresh();
                      }, t('keys.createdNotice'))
                    }
                  >
                    <KeyRound size={16} /> {busy ? t('keys.creating') : t('keys.create')}
                  </button>
                </section>
              )}

              {status?.hasKey && !unlocked && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Lock size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.unlockTitle')}</h2>
                      <p>
                        {t('keys.unlockHelp')}
                        {status.createdAt ? ` ${t('keys.keyCreated', { date: status.createdAt.slice(0, 10) })}` : ''}
                      </p>
                    </div>
                    <span className="pill pill-warn">{t('side.locked')}</span>
                  </div>
                  <div className="field-narrow">
                    <PasswordField
                      label={t('keys.passphrase')}
                      value={passphrase}
                      onChange={setPassphrase}
                      autoComplete="current-password"
                      placeholder={t('keys.passphraseUnlockPh')}
                      autoFocus
                      onEnter={() => document.getElementById('unlock-btn')?.click()}
                    />
                  </div>
                  <button
                    id="unlock-btn"
                    className="btn primary btn-large"
                    disabled={busy || !passphrase}
                    onClick={() =>
                      run(async () => {
                        setStatus(await invoke<KeyStatus>('key.unlock', { passphrase }));
                        setPassphrase('');
                      }, t('keys.unlockedNotice'))
                    }
                  >
                    <Unlock size={16} /> {busy ? t('keys.unlocking') : t('keys.unlock')}
                  </button>
                </section>
              )}

              {status?.hasKey && unlocked && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon ok">
                      <Unlock size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.unlockedTitle')}</h2>
                      <p>
                        {t('keys.unlockedHelp')}
                        {status.createdAt ? ` ${t('keys.keyCreated', { date: status.createdAt.slice(0, 10) })}` : ''}
                      </p>
                    </div>
                    <span className="pill pill-ok">{t('side.unlocked')}</span>
                  </div>
                  <div className="row">
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={16} /> {t('keys.generateLicense')}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => run(async () => setStatus(await invoke<KeyStatus>('key.lock')))}
                    >
                      <Lock size={16} /> {t('keys.lockNow')}
                    </button>
                  </div>
                </section>
              )}

              {status?.publicKeyPem && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Fingerprint size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.publicTitle')}</h2>
                      <p>{t('keys.publicHelp')}</p>
                    </div>
                    <span className="pill">{t('keys.safeToShare')}</span>
                  </div>
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>{t('keys.publicPem')}</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                      >
                        {copied === 'pubkey' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'pubkey' ? t('common.copied') : t('common.copy')}
                      </button>
                    </div>
                    <textarea rows={4} readOnly value={status.publicKeyPem} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                    >
                      {copied === 'pubkey' ? <Check size={16} /> : <Copy size={16} />}
                      {copied === 'pubkey' ? t('common.copiedClipboard') : t('keys.copyPublic')}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ cancelled: boolean; path?: string }>(
                            'key.exportPublic',
                          );
                          if (!r.cancelled) setNotice(t('keys.publicExported', { path: r.path ?? '' }));
                        })
                      }
                    >
                      <Download size={16} /> {t('keys.exportPem')}
                    </button>
                  </div>
                </section>
              )}

              <section className="card">
                <div className="card-head">
                  <span className="card-icon">
                    <FileKey2 size={20} />
                  </span>
                  <div>
                    <h2>{t('keys.backupTitle')}</h2>
                    <p>{t('keys.backupHelp')}</p>
                  </div>
                </div>
                <div className="row">
                  <button
                    className="btn"
                    disabled={busy || !status?.hasKey}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean; path?: string }>(
                          'key.exportEncrypted',
                        );
                        if (!r.cancelled)
                          setNotice(t('keys.encryptedExported', { path: r.path ?? '' }));
                      })
                    }
                  >
                    <Download size={16} /> {t('keys.exportEncrypted')}
                  </button>
                  {!status?.hasKey && (
                    <span className="field-help">{t('keys.createFirstBackup')}</span>
                  )}
                </div>

                <div className="divider" />

                <div className="danger-zone">
                  <div className="danger-head">
                    <ShieldAlert size={18} />
                    <h3>{t('keys.importTitle')}</h3>
                  </div>
                  {status?.hasKey ? (
                    <div className="alert error">
                      <AlertTriangle size={18} />
                      <span>{t('keys.replaceWarn')}</span>
                    </div>
                  ) : (
                    <p className="dim">{t('keys.restoreHelp')}</p>
                  )}
                  <div className="field-narrow">
                    <PasswordField
                      label={t('keys.importPassphrase')}
                      help={t('keys.importPassHelp')}
                      value={importPassphrase}
                      onChange={setImportPassphrase}
                      autoComplete="off"
                      placeholder={t('keys.importPassPh')}
                    />
                  </div>
                  {status?.hasKey && (
                    <label className="checkbox danger-check">
                      <input
                        type="checkbox"
                        checked={confirmReplace}
                        onChange={(e) => setConfirmReplace(e.target.checked)}
                      />
                      {t('keys.confirmReplace')}
                    </label>
                  )}
                  <button
                    className={status?.hasKey ? 'btn btn-danger-solid' : 'btn'}
                    disabled={busy || !importPassphrase || (status?.hasKey === true && !confirmReplace)}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean } & KeyStatus>('key.import', {
                          passphrase: importPassphrase,
                          replace: confirmReplace,
                        });
                        if (!r.cancelled) {
                          setStatus(r);
                          setImportPassphrase('');
                          setConfirmReplace(false);
                          setNotice(t('keys.importedNotice'));
                        }
                      })
                    }
                  >
                    <Upload size={16} />{' '}
                    {status?.hasKey ? t('keys.replaceFromFile') : t('keys.importFile')}
                  </button>
                </div>
              </section>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
