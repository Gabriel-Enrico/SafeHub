import type { Session } from '@supabase/supabase-js';
import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import './App.css';
import './design-system.css';
import { apiBaseUrl, clearStoredSupabaseSession, supabase } from './lib/supabase';
import LoginScreen from './screens/LoginScreen';
import ForgotPasswordScreen from './screens/ForgotPasswordScreen';
import SetPasswordScreen from './screens/SetPasswordScreen';
import WorkspaceScreen from './screens/WorkspaceScreen';
import { applyTheme, getSavedTheme } from './utils/theme';

const configurationError = supabase
  ? undefined
  : 'Configure VITE_SUPABASE_URL e VITE_SUPABASE_PUBLISHABLE_KEY no .env usado pelo build do frontend.';

const SESSION_IDLE_LIMIT_MS = 30 * 60 * 1000;
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_ACTIVITY_WRITE_INTERVAL_MS = 30 * 1000;

function sessionStorageKeys(userId: string) {
  return {
    startedAt: `safehub.session.startedAt.${userId}`,
    lastActivityAt: `safehub.session.lastActivityAt.${userId}`,
  };
}

function initializeSessionTiming(session: Session, signedInNow = false) {
  const keys = sessionStorageKeys(session.user.id);
  const now = Date.now();
  const storedStart = Number(localStorage.getItem(keys.startedAt));
  const signInDate = session.user.last_sign_in_at
    ? Date.parse(session.user.last_sign_in_at)
    : Number.NaN;
  const startedAt = signedInNow
    ? now
    : Number.isFinite(storedStart) && storedStart > 0
      ? storedStart
      : Number.isFinite(signInDate)
        ? signInDate
        : now;
  const storedActivity = Number(localStorage.getItem(keys.lastActivityAt));
  const lastActivityAt = !signedInNow && Number.isFinite(storedActivity) && storedActivity > 0
    ? storedActivity
    : now;

  localStorage.setItem(keys.startedAt, String(startedAt));
  localStorage.setItem(keys.lastActivityAt, String(lastActivityAt));
  return { ...keys, startedAt, lastActivityAt };
}

function clearSessionTiming(userId: string) {
  const keys = sessionStorageKeys(userId);
  localStorage.removeItem(keys.startedAt);
  localStorage.removeItem(keys.lastActivityAt);
}

async function validateSafeHubProfile(accessToken: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/v1/usuarios/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 403 || response.status === 404) {
    throw new Error('Este usuário está desativado ou não possui um perfil SafeHub ativo.');
  }
  if (response.status === 401) {
    throw new Error('A sessão está inválida ou foi bloqueada. Entre novamente.');
  }
  if (!response.ok) {
    throw new Error('Não foi possível verificar o acesso ao SafeHub. Tente novamente.');
  }
}

function AppRoutes() {
  const [session, setSession] = useState<Session | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [loginNotice, setLoginNotice] = useState('');
  const location = useLocation();
  const flow = new URLSearchParams(location.search).get('flow');

  useEffect(() => {
    applyTheme(getSavedTheme());
  }, []);

  useEffect(() => {
    if (!supabase) {
      setIsInitializing(false);
      return;
    }

    let isMounted = true;
    let validationId = 0;
    const applySession = async (nextSession: Session | null, showLoading = false) => {
      const currentValidation = ++validationId;
      if (!nextSession) {
        activeUserIdRef.current = null;
        setSession(null);
        setIsInitializing(false);
        return;
      }

      const timing = initializeSessionTiming(nextSession);
      const now = Date.now();
      if (
        now - timing.startedAt >= SESSION_MAX_AGE_MS ||
        now - timing.lastActivityAt >= SESSION_IDLE_LIMIT_MS
      ) {
        clearSessionTiming(nextSession.user.id);
        activeUserIdRef.current = null;
        setSession(null);
        setLoginNotice(
          now - timing.startedAt >= SESSION_MAX_AGE_MS
            ? 'Sua sessão atingiu o limite de 7 dias. Entre novamente.'
            : 'Sua sessão expirou por inatividade. Entre novamente.'
        );
        setIsInitializing(false);
        window.setTimeout(() => {
          void supabase?.auth.signOut({ scope: 'local' });
        }, 0);
        return;
      }

      if (activeUserIdRef.current === nextSession.user.id) return;

      if (showLoading) setIsInitializing(true);
      try {
        await validateSafeHubProfile(nextSession.access_token);
        if (!isMounted || currentValidation !== validationId) return;
        activeUserIdRef.current = nextSession.user.id;
        setLoginNotice('');
        setSession(nextSession);
      } catch (error) {
        if (!isMounted || currentValidation !== validationId) return;
        activeUserIdRef.current = null;
        setSession(null);
        setLoginNotice(error instanceof Error ? error.message : 'Acesso não autorizado.');
        const isInvalidSession = error instanceof Error && error.message.startsWith('A sessão está inválida');
        const isInactiveProfile = error instanceof Error && error.message.startsWith('Este usuário está desativado');
        if (isInvalidSession || isInactiveProfile) {
          clearSessionTiming(nextSession.user.id);
        }
        if (isInvalidSession) {
          clearStoredSupabaseSession();
        } else if (isInactiveProfile) {
          void supabase?.auth.signOut({ scope: 'local' });
        }
      } finally {
        if (isMounted && currentValidation === validationId) setIsInitializing(false);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'TOKEN_REFRESHED' && nextSession) {
        return;
      }
      if (event === 'SIGNED_IN' && nextSession) {
        initializeSessionTiming(nextSession, true);
      }
      if (event === 'USER_UPDATED' && nextSession && activeUserIdRef.current === nextSession.user.id) {
        setSession(nextSession);
        return;
      }
      if (nextSession && activeUserIdRef.current === nextSession.user.id) return;
      void applySession(nextSession, true);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) return;

    let isSigningOut = false;
    let lastSavedActivityAt = 0;
    const keys = sessionStorageKeys(session.user.id);

    const expireSession = (reason: 'idle' | 'maximum') => {
      if (isSigningOut) return;
      isSigningOut = true;
      activeUserIdRef.current = null;
      setSession(null);
      setIsInitializing(false);
      setLoginNotice(
        reason === 'maximum'
          ? 'Sua sessão atingiu o limite de 7 dias. Entre novamente.'
          : 'Sua sessão expirou por inatividade. Entre novamente.'
      );
      clearSessionTiming(session.user.id);
      void supabase?.auth.signOut({ scope: 'local' });
    };

    const checkExpiration = () => {
      const timing = initializeSessionTiming(session);
      const now = Date.now();
      if (now - timing.startedAt >= SESSION_MAX_AGE_MS) {
        expireSession('maximum');
      } else if (now - timing.lastActivityAt >= SESSION_IDLE_LIMIT_MS) {
        expireSession('idle');
      }
    };

    const recordActivity = () => {
      const timing = initializeSessionTiming(session);
      const now = Date.now();
      if (now - timing.startedAt >= SESSION_MAX_AGE_MS) {
        expireSession('maximum');
        return;
      }
      if (now - timing.lastActivityAt >= SESSION_IDLE_LIMIT_MS) {
        expireSession('idle');
        return;
      }
      if (now - lastSavedActivityAt < SESSION_ACTIVITY_WRITE_INTERVAL_MS) return;
      lastSavedActivityAt = now;
      localStorage.setItem(keys.lastActivityAt, String(now));
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === keys.lastActivityAt) checkExpiration();
    };
    const interval = window.setInterval(checkExpiration, 15 * 1000);
    const activityEvents: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];

    activityEvents.forEach((eventName) =>
      window.addEventListener(eventName, recordActivity, { passive: true })
    );
    document.addEventListener('visibilitychange', checkExpiration);
    window.addEventListener('storage', onStorage);
    checkExpiration();

    return () => {
      window.clearInterval(interval);
      activityEvents.forEach((eventName) =>
        window.removeEventListener(eventName, recordActivity)
      );
      document.removeEventListener('visibilitychange', checkExpiration);
      window.removeEventListener('storage', onStorage);
    };
  }, [session]);

  async function handleSignIn(email: string, password: string) {
    if (!supabase) throw new Error(configurationError);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (error.message.toLowerCase().includes('banned')) {
        throw new Error('Este usuário está desativado. Peça a um administrador para reativar o acesso.');
      }
      throw error;
    }
  }

  async function handleSignOut() {
    if (session) clearSessionTiming(session.user.id);
    if (supabase) await supabase.auth.signOut();
    activeUserIdRef.current = null;
    setIsInitializing(false);
    setSession(null);
  }

  if (isInitializing) {
    return <main className="startup-screen"><span className="loading-dot" /><p>Preparando seu espaço SafeHub…</p></main>;
  }

  if (flow === 'invite' || flow === 'recovery') {
    return <SetPasswordScreen flow={flow} hasSession={Boolean(session)} />;
  }

  if (!session) {
    return <Routes>
      <Route path="/login" element={<LoginScreen configurationError={configurationError} notice={loginNotice} onSignIn={handleSignIn} />} />
      <Route path="/forgot-password" element={<ForgotPasswordScreen />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>;
  }

  return <Routes>
    <Route path="/app/:section" element={<WorkspaceScreen accessToken={session.access_token} email={session.user.email ?? ''} onSignOut={() => void handleSignOut()} />} />
    <Route path="*" element={<Navigate to="/app/home" replace />} />
  </Routes>;
}

export default function App() {
  return <BrowserRouter><AppRoutes /></BrowserRouter>;
}
