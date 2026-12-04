import { cookies } from 'next/headers'
import { precioDe, type Tamano } from '@/lib/catalogo'
import { q } from '@/lib/db'
import type { ModEntrada } from '@/lib/lineas-pedido'

const NOMBRE = 'ticket_caja'

export type ExtraTicket = { id: string; cobrar: boolean }

export type LineaTicket = {
  producto_id: string
  tamano: Tamano
  cantidad: number
  quita: string[]
  extras: ExtraTicket[]
}

export type VistaLinea = {
  producto_id: string
  nombre: string
  categoria: string
  tamano: Tamano
  cantidad: number
  precio: number
  resumen: string
}

export async function leerTicket(): Promise<LineaTicket[]> {
  const raw = (await cookies()).get(NOMBRE)?.value
  if (!raw) return []
  try {
    const data = JSON.parse(raw) as LineaTicket[]
    if (!Array.isArray(data)) return []
    return data
      .filter(l => l && typeof l.producto_id === 'string' && l.cantidad > 0)
      .slice(0, 40)
      .map(l => ({
        producto_id: l.producto_id,
        tamano: l.tamano === 'doble' || l.tamano === 'triple' ? l.tamano : 'simple',
        cantidad: Math.min(99, Math.floor(Number(l.cantidad) || 1)),
        quita: Array.isArray(l.quita) ? l.quita.filter(Boolean) : [],
        extras: Array.isArray(l.extras)
          ? l.extras.filter(e => e && e.id).map(e => ({ id: e.id, cobrar: !!e.cobrar }))
          : [],
      }))
  } catch {
    return []
  }
}

export async function guardarTicket(lineas: LineaTicket[]) {
  const jar = await cookies()
  if (lineas.length === 0) {
    jar.delete(NOMBRE)
    return
  }
  jar.set(NOMBRE, JSON.stringify(lineas), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 12,
  })
}

export function firmaLinea(l: LineaTicket) {
  const quita = [...l.quita].sort().join(',')
  const extras = [...l.extras].map(e => `${e.id}:${e.cobrar ? 1 : 0}`).sort().join(',')
  return `${l.producto_id}|${l.tamano}|${quita}|${extras}`
}

/** Lo que se manda a crearVenta: el precio lo recalcula el servidor. */
type ItemTicket = { producto_id: string; tamano: Tamano; cantidad: number; mods: ModEntrada[] }

type ProductoPrecio = {
  id: string
  categoria: string
  nombre: string
  precio_simple: number
  precio_doble: number | null
  precio_triple: number | null
}

export async function resolverTicket(lineas: LineaTicket[]) {
  if (lineas.length === 0) return { vista: [] as VistaLinea[], items: [] as ItemTicket[] }

  const idsProd = [...new Set(lineas.map(l => l.producto_id))]
  const idsIns = [...new Set(lineas.flatMap(l => [...l.quita, ...l.extras.map(e => e.id)]))]
  const productos = await q<ProductoPrecio>(
    `select id, categoria, nombre, precio_simple, precio_doble, precio_triple
       from productos where id = any($1::uuid[])`,
    [idsProd],
  )
  const insumos = idsIns.length
    ? await q<{ id: string; nombre: string }>('select id, nombre from insumos where id = any($1::uuid[])', [idsIns])
    : []
  const agregados = idsIns.length
    ? await q<{ insumo_id: string; para: string; precio: number }>(
        'select insumo_id, para, precio from agregados where insumo_id = any($1::uuid[])',
        [idsIns],
      )
    : []

  const porProd = new Map(productos.map(p => [p.id, p]))
  const porIns = new Map(insumos.map(i => [i.id, i.nombre]))
  const vista: VistaLinea[] = []
  const items: ItemTicket[] = []

  for (const l of lineas) {
    const p = porProd.get(l.producto_id)
    if (!p) continue
    const para = p.categoria === 'pizzita' ? 'pizzita' : 'hamburguesa'
    const base = precioDe(p, l.tamano) ?? 0
    let extra = 0
    const partes: string[] = []
    for (const id of l.quita) {
      const nombre = porIns.get(id)
      if (nombre) partes.push(`sin ${nombre.toLowerCase()}`)
    }
    for (const e of l.extras) {
      if (l.quita.includes(e.id)) continue
      const nombre = porIns.get(e.id) ?? 'extra'
      const precio = Number(agregados.find(a => a.insumo_id === e.id && a.para === para)?.precio ?? 0)
      if (e.cobrar && precio > 0) {
        extra += precio
        partes.push(`+${nombre.toLowerCase()}`)
      } else {
        partes.push(`+${nombre.toLowerCase()} (gratis)`)
      }
    }
    const resumen = partes.join(' · ')
    vista.push({
      producto_id: p.id,
      nombre: p.nombre,
      categoria: p.categoria,
      tamano: l.tamano,
      cantidad: l.cantidad,
      precio: base + extra,
      resumen,
    })
    items.push({
      producto_id: p.id,
      tamano: l.tamano,
      cantidad: l.cantidad,
      mods: [
        ...l.quita.map(id => ({ insumo_id: id, accion: 'quitar' as const })),
        ...l.extras.filter(e => !l.quita.includes(e.id)).map(e => ({ insumo_id: e.id, accion: 'agregar' as const, cobrar: e.cobrar })),
      ],
    })
  }

  return { vista, items }
}
