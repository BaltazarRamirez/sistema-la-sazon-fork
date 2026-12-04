'use server'

import { redirect } from 'next/navigation'
import bcrypt from 'bcryptjs'
import { q, q1 } from '@/lib/db'

const MAX_FALLIDOS = 5 // intentos fallidos por email
const VENTANA_MIN = 15 // en estos minutos
import { createSession, deleteSession } from '@/lib/session'

export interface LoginState {
  error?: string
}

export async function login(_state: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const password = String(formData.get('password') ?? '')

  if (!email || !password) {
    return { error: 'Completá email y contraseña.' }
  }

  try {
    const fallidos = await q1<{ n: number }>(
      `select count(*)::int as n from login_intentos
        where email = $1 and creado_en > now() - make_interval(mins => $2)`,
      [email, VENTANA_MIN]
    )
    if ((fallidos?.n ?? 0) >= MAX_FALLIDOS) {
      return { error: `Demasiados intentos. Esperá ${VENTANA_MIN} minutos y probá de nuevo.` }
    }
    const user = await q1<{ id: string; email: string; password_hash: string }>(
      'select id, email, password_hash from usuarios where email = $1',
      [email]
    )
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      await q('insert into login_intentos (email) values ($1)', [email])
      return { error: 'Email o contraseña incorrectos.' }
    }
    await q('delete from login_intentos where email = $1', [email])
    await createSession(user.id, user.email)
  } catch (err) {
    console.error('Error en login:', err)
    return { error: 'Error del servidor al iniciar sesión. Avisá al administrador.' }
  }

  redirect('/')
}

export async function logout() {
  await deleteSession()
  redirect('/login')
}
