import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !anonKey) {
  // Deliberate: the app must not silently run against nothing. The README
  // explains how to set these. In local dev, copy .env.example to .env.
  console.warn(
    '[AI Job Hunter] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. ' +
      'Sign-in and data features are disabled until they are configured — see README.md.'
  );
}

export const supabase = createClient(url ?? 'https://placeholder.supabase.co', anonKey ?? 'placeholder');

export const isConfigured = Boolean(url && anonKey && !url.includes('placeholder'));

/** Call a Supabase Edge Function with the user's JWT attached. */
export async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw new Error(error.message || `Edge Function ${name} failed`);
  return data as T;
}
