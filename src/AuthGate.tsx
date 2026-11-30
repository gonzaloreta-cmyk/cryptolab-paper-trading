import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createClient, type Session } from '@supabase/supabase-js';
import { Eye, EyeOff } from 'lucide-react';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const appUrl = 'https://cryptolab-paper-trading-2tql-llp44qgby-gonxuy.vercel.app';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

type AuthMode = 'login' | 'signup' | 'recover' | 'reset';

export default function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<AuthMode>('login');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const { data: listener } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') {
        setMode('reset');
        setMessage('Ingresá tu nueva contraseña.');
      }
    });
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (window.location.hash.includes('type=recovery')) {
        setMode('reset');
        setMessage('Ingresá tu nueva contraseña.');
      }
      setLoading(false);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'recover') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: appUrl,
        });
        if (error) setMessage(error.message);
        else setMessage('Si el correo está registrado, recibirás un enlace para restablecer la contraseña. Revisá también Spam.');
        return;
      }

      if (mode === 'reset') {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) {
          setMessage(error.message);
        } else {
          await supabase.auth.signOut();
          setPassword('');
          setShowPassword(false);
          setMode('login');
          setMessage('Contraseña actualizada. Ya podés iniciar sesión con la nueva contraseña.');
        }
        return;
      }

      const result = mode === 'login'
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: { emailRedirectTo: window.location.origin },
          });
      if (result.error) setMessage(result.error.message);
      else if (mode === 'signup' && !result.data.session) setMessage('Cuenta creada. Revisá tu correo para confirmar el registro. El enlace volverá a esta aplicación.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'No se pudo completar la autenticación.');
    } finally {
      setBusy(false);
    }
  }

  function changeMode(next: AuthMode) {
    setMode(next);
    setMessage('');
    setPassword('');
    setShowPassword(false);
  }

  if (loading) return <div className="auth-screen"><div className="auth-card">Verificando acceso seguro…</div></div>;
  if (session && mode !== 'reset') return <><button className="auth-signout" onClick={() => void supabase.auth.signOut()}>Cerrar sesión</button>{children}</>;

  const needsPassword = mode === 'login' || mode === 'signup' || mode === 'reset';
  const title = mode === 'login' ? 'Iniciar sesión'
    : mode === 'signup' ? 'Crear cuenta'
    : mode === 'recover' ? 'Recuperar contraseña'
    : 'Nueva contraseña';
  const submitLabel = mode === 'login' ? 'Entrar'
    : mode === 'signup' ? 'Crear cuenta'
    : mode === 'recover' ? 'Enviar enlace'
    : 'Guardar contraseña';

  return <main className="auth-screen">
    <form className="auth-card" onSubmit={submit}>
      <div className="auth-brand">CryptoLab <span>· PAPER TRADING</span></div>
      <h1>{title}</h1>
      <p>{mode === 'recover'
        ? 'Te enviaremos un enlace para crear una contraseña nueva.'
        : mode === 'reset'
          ? 'Elegí una contraseña nueva para proteger tu cuenta.'
          : 'Acceso privado a tu cartera y operaciones simuladas.'}</p>
      {mode !== 'reset' && <><label htmlFor="auth-email">Correo electrónico</label>
      <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /></>}
      {needsPassword && <>
        <label htmlFor="auth-password">{mode === 'reset' ? 'Nueva contraseña' : 'Contraseña'}</label>
        <div className="auth-password-wrap">
          <input id="auth-password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={8} required value={password} onChange={e => setPassword(e.target.value)} />
          <button
            type="button"
            className="auth-password-toggle"
            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-pressed={showPassword}
            onClick={() => setShowPassword(value => !value)}
          >{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </div>
      </>}
      <button type="submit" disabled={busy}>{busy ? 'Procesando…' : submitLabel}</button>
      {message && <p className="auth-message" role="status">{message}</p>}
      {mode === 'login' && <>
        <button type="button" className="auth-switch" onClick={() => changeMode('recover')}>¿Olvidaste tu contraseña?</button>
        <button type="button" className="auth-switch" onClick={() => changeMode('signup')}>No tengo cuenta · Registrarme</button>
      </>}
      {mode === 'signup' && <button type="button" className="auth-switch" onClick={() => changeMode('login')}>Ya tengo cuenta · Iniciar sesión</button>}
      {(mode === 'recover' || mode === 'reset') && <button type="button" className="auth-switch" onClick={() => changeMode('login')}>Volver a iniciar sesión</button>}
    </form>
  </main>;
}
