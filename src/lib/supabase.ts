import { createClient, SupabaseClient } from '@supabase/supabase-js';

const metaEnv =
  typeof import.meta !== 'undefined' &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ? (import.meta as unknown as { env: Record<string, string | undefined> }).env
    : {};

const procEnv =
  typeof process !== 'undefined' && process.env
    ? (process.env as Record<string, string | undefined>)
    : {};

function cleanEnvValue(value?: string): string {
  return String(value || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
}

export const SUPABASE_URL: string = cleanEnvValue(
  metaEnv.VITE_SUPABASE_URL ||
    metaEnv.NEXT_PUBLIC_SUPABASE_URL ||
    procEnv.VITE_SUPABASE_URL ||
    procEnv.NEXT_PUBLIC_SUPABASE_URL ||
    procEnv.SUPABASE_URL
);

export const SUPABASE_ANON_KEY: string = cleanEnvValue(
  metaEnv.VITE_SUPABASE_ANON_KEY ||
    metaEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    procEnv.VITE_SUPABASE_ANON_KEY ||
    procEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    procEnv.SUPABASE_ANON_KEY
);

export const isSupabaseConfigured: boolean = Boolean(
  SUPABASE_URL &&
    /^https?:\/\//i.test(SUPABASE_URL) &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_ANON_KEY.includes('your_supabase_anon_key')
);

export function getSupabaseConfigError(): string | null {
  if (!SUPABASE_URL || !/^https?:\/\//i.test(SUPABASE_URL)) {
    return 'Supabase URL is not configured. Set VITE_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL in your environment variables.';
  }
  if (!SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.includes('your_supabase_anon_key')) {
    return 'Supabase anon key is not configured. Set VITE_SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY in your environment variables.';
  }
  return null;
}

export function assertSupabaseConfigured(): void {
  const err = getSupabaseConfigError();
  if (err) {
    throw new Error(err);
  }
}

// Create client strictly from configured env vars; placeholder prevents module-load crash
// while assertSupabaseConfigured() surfaces the exact configuration error on any DB operation.
export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured ? SUPABASE_URL : 'https://unconfigured.invalid',
  isSupabaseConfigured ? SUPABASE_ANON_KEY : 'unconfigured-anon-key',
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  }
);

export default supabase;
