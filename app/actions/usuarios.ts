'use server'

import bcrypt from 'bcryptjs'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireRol } from '@/lib/dal'
import { mensajeError, q1, tx } from '@/lib/db'
import { esRol } from '@/lib/permisos'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_CLAVE = 8

function volver(extra: string): never {
  revalidatePath('/usuarios')
  redirect(`/usuarios${extra}`)
}
function error(msg: string): never {
  volver(`?error=${encodeURIComponent(msg)}`)
}

export async function crearUsuario(formData: FormData): Promise<void> {
  await requireRol('dueno')
  const email = String(formData.get('email') ?? '').trim().toLowerCase().slice(0, 120)
  const nombre = String(formData.get('nombre') ?? '').trim().slice(0, 60)
  const rol = String(formData.get('rol') ?? '')
  const clave = String(formData.get('clave') ?? '')
  if (!EMAIL.test(email)) error('Revisá el email.')
  if (!esRol(rol)) error('Elegí el rol.')
  if (clave.length < MIN_CLAVE) error(`La contraseña tiene que tener al menos ${MIN_CLAVE} caracteres.`)
  try {
    const hash = await bcrypt.hash(clave, 10)
    await q1(
      `insert into usuarios (email, nombre, password_hash, rol) values ($1, nullif($2, ''), $3, $4)`,
      [email, nombre, hash, rol],
    )
  } catch (e) {
    if ((e as { code?: string }).code === '23505') error('Ya hay un usuario con ese email.')
    error(mensajeError(e))
  }
  volver('?ok=creado')
}

/** Cambia rol o activo. Cierra las sesiones abiertas de ese usuario. */
export async function actualizarUsuario(formData: FormData): Promise<void> {
  const yo = await requireRol('dueno')
  const id = String(formData.get('id') ?? '')
  const rol = String(formData.get('rol') ?? '')
  const activo = formData.get('activo') === '1'
  const nombre = String(formData.get('nombre') ?? '').trim().slice(0, 60)
  const email = String(formData.get('email') ?? '').trim().toLowerCase().slice(0, 120)
  if (!esRol(rol)) error('Rol inválido.')
  if (!EMAIL.test(email)) error('Revisá el email.')
  if (id === yo.userId && (rol !== 'dueno' || !activo)) error('No podés quitarte el rol de dueño ni desactivarte a vos mismo.')
  try {
    await tx(async c => {
      const r = await c.query(
        `update usuarios
            set sesion_version = sesion_version + case when rol is distinct from $2 or activo is distinct from $3 then 1 else 0 end,
                rol = $2, activo = $3, nombre = nullif($4, ''), email = $5
          where id::text = $1`,
        [id, rol, activo, nombre, email],
      )
      if (!r.rowCount) throw new Error('El usuario no existe.')
      const d = await c.query(`select count(*)::int as n from usuarios where rol = 'dueno' and activo`)
      if (d.rows[0].n < 1) throw new Error('Tiene que quedar al menos un dueño activo.')
    })
  } catch (e) {
    if ((e as { code?: string }).code === '23505') error('Ya hay otro usuario con ese email.')
    error(e instanceof Error && !('code' in e) ? e.message : mensajeError(e))
  }
  volver('?ok=guardado')
}

export async function cambiarClave(formData: FormData): Promise<void> {
  await requireRol('dueno')
  const id = String(formData.get('id') ?? '')
  const clave = String(formData.get('clave') ?? '')
  if (clave.length < MIN_CLAVE) error(`La contraseña tiene que tener al menos ${MIN_CLAVE} caracteres.`)
  let ok = false
  try {
    const hash = await bcrypt.hash(clave, 10)
    const r = await q1<{ id: string }>(
      `update usuarios set password_hash = $2, sesion_version = sesion_version + 1 where id::text = $1 returning id`,
      [id, hash],
    )
    ok = !!r
  } catch (e) {
    error(mensajeError(e))
  }
  if (!ok) error('El usuario no existe.')
  volver('?ok=clave')
}
