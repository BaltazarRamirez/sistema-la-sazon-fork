import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'

/** Mesas del salón (la columna pedidos.mesa admite de 1 a 12). */
export const MESAS = 12

function secreto(): string {
  const s = process.env.SESSION_SECRET
  if (!s && process.env.NODE_ENV === 'production') throw new Error('Falta SESSION_SECRET en las variables de entorno')
  return s || 'dev-la-sazon-session-secret-solo-local'
}

/**
 * Código que va en el QR de cada mesa (?mesa=3&t=...). Sin él, cualquiera podría
 * mandar pedidos a una mesa escribiendo la URL a mano desde afuera del local.
 * Si se cambia SESSION_SECRET hay que reimprimir los QR.
 */
export function tokenMesa(mesa: number): string {
  return createHmac('sha256', secreto()).update(`mesa:${mesa}`).digest('base64url').slice(0, 12)
}

/** Devuelve el número de mesa si el par mesa + código es válido; si no, null. */
export function mesaValida(mesaRaw: unknown, token: unknown): number | null {
  const m = typeof mesaRaw === 'number' ? mesaRaw : Number(String(mesaRaw ?? '').trim())
  if (!Number.isInteger(m) || m < 1 || m > MESAS) return null
  if (typeof token !== 'string' || !token) return null
  const esperado = Buffer.from(tokenMesa(m))
  const recibido = Buffer.from(token.trim())
  if (esperado.length !== recibido.length || !timingSafeEqual(esperado, recibido)) return null
  return m
}

export function urlsMesas(): { mesa: number; t: string }[] {
  return Array.from({ length: MESAS }, (_, i) => ({ mesa: i + 1, t: tokenMesa(i + 1) }))
}
