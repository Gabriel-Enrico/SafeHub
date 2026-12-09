import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabaseAuthStorageKey = supabaseUrl
  ? `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`
  : null;

export const supabase =
  supabaseUrl && publishableKey
    ? createClient(supabaseUrl, publishableKey, {
        auth: {
          storageKey: supabaseAuthStorageKey ?? undefined,
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      })
    : null;

export function clearStoredSupabaseSession() {
  if (!supabaseAuthStorageKey || typeof localStorage === 'undefined') return;
  localStorage.removeItem(supabaseAuthStorageKey);
}

export const apiBaseUrl =
  import.meta.env.VITE_API_URL || 'http://localhost:3000';

export async function getCurrentAccessToken(): Promise<string> {
  if (!supabase) throw new Error('A autenticação do Supabase não está configurada.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) throw new Error('Sua sessão expirou. Entre novamente.');
  return data.session.access_token;
}
