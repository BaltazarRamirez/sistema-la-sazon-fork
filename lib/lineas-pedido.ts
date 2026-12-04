import 'server-only'
import type { PoolClient } from 'pg'
import { precioDe, type Tamano } from '@/lib/catalogo'

export class ErrorLinea extends Error {}

export type ModEntrada = { insumo_id: string; accion: 'quitar' | 'agregar'; cobrar?: boolean }

export type LineaEntrada = {
  producto_id: string
  tamano: Tamano
  cantidad: number
  mods?: ModEntrada[]
}

export type ModResuelto = {
  insumo_id: string
  accion: 'quitar' | 'agregar'
  cantidad: number
  cobrado: boolean
  precio: number
}

export type LineaResuelta = {
  producto_id: string
  nombre: string
  categoria: string
  tamano: Tamano
  cantidad: number
  /** Precio por unidad: base del tamaño + agregados cobrados */
  precio: number
  regalo: boolean
  mods: ModResuelto[]
  /** "sin huevo · +panceta" */
  detalle: string
}

/**
 * Arma las líneas de un pedido con los precios y cantidades de la base (nunca los del navegador).
 * - quitar: el insumo tiene que estar en la receta del producto.
 * - agregar: tiene que ser un agregado activo para esa categoría; si se cobra, suma su precio.
 */
export async function resolverLineas(
  c: PoolClient,
  items: LineaEntrada[],
  opts: { soloActivos: boolean; cobrarSiempre: boolean },
): Promise<LineaResuelta[]> {
  const ids = [...new Set(items.map(i => i.producto_id))]
  const prods = await c.query(
    `select id, nombre, categoria, activo, precio_simple, precio_doble, precio_triple
       from productos where id = any($1::uuid[])`,
    [ids],
  )
  const porId = new Map(prods.rows.map(p => [p.id as string, p]))

  const insumoIds = [...new Set(items.flatMap(i => (i.mods ?? []).map(m => m.insumo_id)))]
  const ins = insumoIds.length
    ? (await c.query(
        `select i.id, i.nombre, a.para, a.precio, a.cantidad, a.activo
           from insumos i left join agregados a on a.insumo_id = i.id
          where i.id = any($1::uuid[])`,
        [insumoIds],
      )).rows
    : []
  const enReceta = insumoIds.length
    ? new Set((await c.query(
        `select producto_id || ':' || insumo_id as k from receta_items
          where producto_id = any($1::uuid[]) and insumo_id = any($2::uuid[])`,
        [ids, insumoIds],
      )).rows.map(r => r.k as string))
    : new Set<string>()

  const out: LineaResuelta[] = []
  for (const it of items) {
    const p = porId.get(it.producto_id)
    if (!p || (opts.soloActivos && !p.activo)) throw new ErrorLinea('Un producto ya no está en la carta. Actualizá la página.')
    const base = precioDe(p, it.tamano)
    if (base == null) throw new ErrorLinea(`${p.nombre} no tiene precio para ese tamaño.`)
    const para = p.categoria === 'pizzita' ? 'pizzita' : 'hamburguesa'

    const mods: ModResuelto[] = []
    const partes: string[] = []
    const vistos = new Set<string>()
    let extra = 0
    for (const m of it.mods ?? []) {
      const clave = `${m.accion}:${m.insumo_id}`
      if (vistos.has(clave)) continue
      vistos.add(clave)
      const nombre = String(ins.find(r => r.id === m.insumo_id)?.nombre ?? '').toLowerCase()
      if (m.accion === 'quitar') {
        if (!enReceta.has(`${it.producto_id}:${m.insumo_id}`)) continue
        mods.push({ insumo_id: m.insumo_id, accion: 'quitar', cantidad: 0, cobrado: false, precio: 0 })
        partes.push(`sin ${nombre}`)
        continue
      }
      if ((it.mods ?? []).some(x => x.accion === 'quitar' && x.insumo_id === m.insumo_id)) continue
      const a = ins.find(r => r.id === m.insumo_id && r.para === para && r.activo)
      if (!a) throw new ErrorLinea(`Un agregado de ${p.nombre} ya no está disponible.`)
      const precio = Number(a.precio)
      const cobrado = (opts.cobrarSiempre || m.cobrar !== false) && precio > 0
      if (cobrado) extra += precio
      mods.push({ insumo_id: m.insumo_id, accion: 'agregar', cantidad: Number(a.cantidad), cobrado, precio: cobrado ? precio : 0 })
      partes.push(cobrado ? `+${nombre}` : `+${nombre} (gratis)`)
    }

    out.push({
      producto_id: it.producto_id,
      nombre: p.nombre,
      categoria: p.categoria,
      tamano: it.tamano,
      cantidad: it.cantidad,
      precio: base + extra,
      regalo: false,
      mods,
      detalle: partes.join(' · '),
    })
  }
  return out
}

/** Guarda los ítems y su armado. Después hay que llamar a procesar_pedido(). */
export async function insertarLineas(c: PoolClient, pedidoId: string, lineas: LineaResuelta[]) {
  for (const l of lineas) {
    const r = await c.query(
      `insert into pedido_items (pedido_id, producto_id, tamano, cantidad, precio_unitario, es_regalo)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [pedidoId, l.producto_id, l.tamano, l.cantidad, l.precio, l.regalo],
    )
    const itemId: string = r.rows[0].id
    for (const m of l.mods) {
      await c.query(
        `insert into pedido_item_mods (pedido_item_id, insumo_id, accion, cantidad, cobrado, precio)
         values ($1, $2, $3, $4, $5, $6)`,
        [itemId, m.insumo_id, m.accion, m.cantidad, m.cobrado, m.precio],
      )
    }
  }
}
