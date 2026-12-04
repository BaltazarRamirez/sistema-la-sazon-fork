'use server'

import { revalidatePath } from 'next/cache'
import { TAMANOS, precioDe, type Tamano } from '@/lib/catalogo'
import { mensajeError, tx } from '@/lib/db'

/** WhatsApp del local (preview). No exportar: en "use server" solo van funciones async. */
const WA_LOCAL = '5493815550100'
const MESAS = 12
const MAX_LINEAS = 40
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ModPedidoCarta = { insumo_id: string; accion: 'quitar' | 'agregar' }

type ItemPedidoCarta = {
  producto_id: string
  tamano: Tamano
  cantidad: number
  /** Lo que el cliente sacó o agregó. El precio de los agregados lo pone el servidor. */
  mods?: ModPedidoCarta[]
}

type ResultadoPedidoCarta =
  | { ok: true; numero: number; total: number; waUrl: string | null }
  | { ok?: false; error: string }

class ErrorVisible extends Error {}

/**
 * Pedido desde la carta pública (sin login).
 * - mesa: salón → entra pendiente a la cola; desde ahí se pasa a cocina.
 * - sin mesa: WhatsApp → entra pendiente y se abre el chat con el pedido armado.
 * Los precios salen siempre de la base, nunca de lo que manda el navegador.
 */
export async function crearPedidoCarta(d: {
  items: ItemPedidoCarta[]
  mesa?: number | null
  nombre?: string | null
  telefono?: string | null
  direccion?: string | null
  notas?: string | null
  modo: 'mesa' | 'whatsapp'
}): Promise<ResultadoPedidoCarta> {
  if (!Array.isArray(d.items) || !d.items.length) return { error: 'Agregá al menos un producto.' }
  if (d.items.length > MAX_LINEAS) return { error: 'El pedido tiene demasiados productos.' }
  const esMesa = d.modo === 'mesa'
  if (esMesa) {
    const m = d.mesa
    if (m == null || !Number.isInteger(m) || m < 1 || m > MESAS) return { error: 'Mesa inválida. Escaneá el QR de tu mesa.' }
  } else if (d.modo !== 'whatsapp') {
    return { error: 'Pedido inválido.' }
  }
  const telefono = (d.telefono ?? '').replace(/\D/g, '')
  if (!esMesa && telefono.length < 8) return { error: 'Necesitamos tu WhatsApp para el pedido.' }
  for (const it of d.items) {
    if (!UUID.test(it.producto_id) || !TAMANOS.includes(it.tamano) || !Number.isInteger(it.cantidad) || it.cantidad < 1 || it.cantidad > 99) {
      return { error: 'Hay un producto con cantidad o tamaño inválido.' }
    }
    for (const m of it.mods ?? []) {
      if (!UUID.test(m.insumo_id) || (m.accion !== 'quitar' && m.accion !== 'agregar')) return { error: 'Hay un producto mal armado.' }
    }
  }

  const mesa = esMesa ? d.mesa! : null
  const nombre = (d.nombre ?? '').trim().slice(0, 80)
  const direccion = (d.direccion ?? '').trim().slice(0, 200)
  const notasCliente = (d.notas ?? '').trim().slice(0, 500)

  try {
    const res = await tx(async c => {
      // 1. Productos y agregados, con precios de la base
      const ids = [...new Set(d.items.map(i => i.producto_id))]
      const prods = await c.query(
        `select id, nombre, categoria, precio_simple, precio_doble, precio_triple
           from productos where activo and id = any($1::uuid[])`,
        [ids],
      )
      const porId = new Map(prods.rows.map(p => [p.id as string, p]))
      const insumoIds = [...new Set(d.items.flatMap(i => (i.mods ?? []).map(m => m.insumo_id)))]
      const ins = insumoIds.length
        ? await c.query(
            `select i.id, i.nombre, a.para, a.precio, a.activo as agregado_activo
               from insumos i left join agregados a on a.insumo_id = i.id
              where i.id = any($1::uuid[])`,
            [insumoIds],
          )
        : { rows: [] }

      const lineas: { producto_id: string; nombre: string; tamano: string; cantidad: number; precio: number; detalle: string }[] = []
      for (const it of d.items) {
        const p = porId.get(it.producto_id)
        if (!p) throw new ErrorVisible('Un producto ya no está en la carta. Actualizá la página.')
        const base = precioDe(p, it.tamano)
        if (base == null) throw new ErrorVisible(`${p.nombre} no tiene ese tamaño.`)
        let extra = 0
        const partes: string[] = []
        for (const m of it.mods ?? []) {
          if (m.accion === 'quitar') {
            const i = ins.rows.find(r => r.id === m.insumo_id)
            if (i) partes.push(`sin ${String(i.nombre).toLowerCase()}`)
            continue
          }
          const a = ins.rows.find(r => r.id === m.insumo_id && r.para === p.categoria && r.agregado_activo)
          if (!a) throw new ErrorVisible(`Un agregado de ${p.nombre} ya no está disponible.`)
          extra += Number(a.precio)
          partes.push(`+${String(a.nombre).toLowerCase()}`)
        }
        lineas.push({
          producto_id: it.producto_id,
          nombre: p.nombre,
          tamano: it.tamano,
          cantidad: it.cantidad,
          precio: base + extra,
          detalle: partes.join(' · '),
        })
      }
      const total = lineas.reduce((a, l) => a + l.precio * l.cantidad, 0)

      // 2. Cliente (sólo WhatsApp): se crea o actualiza por su número
      let clienteId: string | null = null
      if (!esMesa) {
        const cli = await c.query(
          `insert into clientes (telefono, nombre, direccion_default)
           values ($1, nullif($2, ''), nullif($3, ''))
           on conflict (telefono) do update set
             nombre = coalesce(nullif(excluded.nombre, ''), clientes.nombre),
             direccion_default = coalesce(nullif(excluded.direccion_default, ''), clientes.direccion_default)
           returning id`,
          [telefono, nombre, direccion],
        )
        clienteId = cli.rows[0].id
      }

      // 3. Pedido + ítems. Lo armado (sin / extras) va en las notas, igual que en la caja.
      const armado = lineas.filter(l => l.detalle).map(l => `${l.nombre}: ${l.detalle}`)
      const notas = [
        esMesa ? `Pedido desde carta · mesa ${mesa}` : 'Pedido desde carta · WhatsApp',
        esMesa && nombre ? `A nombre de ${nombre}` : null,
        notasCliente || null,
        ...armado,
      ].filter(Boolean).join(' · ')
      const ped = await c.query(
        `insert into pedidos (cliente_id, canal, modalidad, estado, direccion_entrega, medio_pago, subtotal, descuento, total, notas, mesa)
         values ($1, $2, $3, 'pendiente', nullif($4, ''), $5, $6, 0, $6, $7, $8)
         returning id, numero`,
        [
          clienteId,
          esMesa ? 'mostrador' : 'whatsapp',
          esMesa ? 'salon' : (direccion ? 'delivery' : 'take_away'),
          esMesa ? '' : direccion,
          esMesa ? 'efectivo' : 'transferencia',
          total,
          notas,
          mesa,
        ],
      )
      const pedidoId: string = ped.rows[0].id
      for (const l of lineas) {
        await c.query(
          `insert into pedido_items (pedido_id, producto_id, tamano, cantidad, precio_unitario, es_regalo)
           values ($1, $2, $3, $4, $5, false)`,
          [pedidoId, l.producto_id, l.tamano, l.cantidad, l.precio],
        )
      }
      // Costo de receta, stock y fidelización: lo mismo que una venta de la caja.
      await c.query('select procesar_pedido($1)', [pedidoId])

      return { numero: ped.rows[0].numero as number, total, lineas }
    })

    let waUrl: string | null = null
    if (!esMesa) {
      const texto = [
        `Hola! Pedido desde la carta #${res.numero}`,
        nombre ? `Nombre: ${nombre}` : null,
        `WhatsApp: ${telefono}`,
        direccion ? `Dirección: ${direccion}` : 'Retiro en el local',
        '',
        ...res.lineas.map(l => `• ${l.cantidad}× ${l.nombre} (${l.tamano})${l.detalle ? ` — ${l.detalle}` : ''}`),
        '',
        `Total: $${Math.round(res.total).toLocaleString('es-AR')}`,
        notasCliente ? `Nota: ${notasCliente}` : null,
      ].filter(x => x != null).join('\n')
      waUrl = `https://wa.me/${WA_LOCAL}?text=${encodeURIComponent(texto)}`
    }

    revalidatePath('/', 'layout')
    return { ok: true, numero: res.numero, total: res.total, waUrl }
  } catch (err) {
    if (err instanceof ErrorVisible) return { error: err.message }
    return { error: mensajeError(err, 'No se pudo enviar el pedido. Probá de nuevo.') }
  }
}
