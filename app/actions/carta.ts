'use server'

import { revalidatePath } from 'next/cache'
import { TAMANOS, precioDe, type Tamano } from '@/lib/catalogo'
import { mensajeError, tx } from '@/lib/db'
import { mesaValida } from '@/lib/mesa'

const MAX_LINEAS = 40
// Límites para que nadie llene la cola (y el stock) de pedidos falsos desde la carta pública.
const MAX_PENDIENTES_MESA = 4 // pedidos pendientes de una misma mesa en 15 minutos
const MAX_PENDIENTES_TELEFONO = 3 // pedidos pendientes de un mismo WhatsApp en 30 minutos
const MAX_PENDIENTES_CARTA = 40 // pedidos pendientes de la carta en total, en 15 minutos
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
  /** Código del QR de la mesa */
  token?: string | null
  nombre?: string | null
  telefono?: string | null
  direccion?: string | null
  notas?: string | null
  modo: 'mesa' | 'whatsapp'
}): Promise<ResultadoPedidoCarta> {
  if (!Array.isArray(d.items) || !d.items.length) return { error: 'Agregá al menos un producto.' }
  if (d.items.length > MAX_LINEAS) return { error: 'El pedido tiene demasiados productos.' }
  const esMesa = d.modo === 'mesa'
  const mesaOk = esMesa ? mesaValida(d.mesa, d.token) : null
  if (esMesa) {
    if (mesaOk == null) return { error: 'Mesa inválida. Escaneá el QR de tu mesa.' }
  } else if (d.modo !== 'whatsapp') {
    return { error: 'Pedido inválido.' }
  }
  const waLocal = (process.env.WHATSAPP_LOCAL ?? '').replace(/\D/g, '')
  if (!esMesa && !waLocal) return { error: 'Por ahora no tomamos pedidos por WhatsApp desde la carta.' }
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

  const mesa = mesaOk
  const nombre = (d.nombre ?? '').trim().slice(0, 80)
  const direccion = (d.direccion ?? '').trim().slice(0, 200)
  const notasCliente = (d.notas ?? '').trim().slice(0, 500)

  try {
    const res = await tx(async c => {
      // 0. Límites contra pedidos falsos (se cuentan sólo los que siguen pendientes)
      const lim = await c.query(
        `select
           count(*) filter (where creado_en > now() - interval '15 minutes') as total,
           count(*) filter (where creado_en > now() - interval '15 minutes' and mesa = $1) as mesa
         from pedidos where origen = 'carta' and estado = 'pendiente'`,
        [mesa],
      )
      if (Number(lim.rows[0].total) >= MAX_PENDIENTES_CARTA) {
        throw new ErrorVisible('Estamos con muchos pedidos. Probá en unos minutos o pedí en el mostrador.')
      }
      if (esMesa && Number(lim.rows[0].mesa) >= MAX_PENDIENTES_MESA) {
        throw new ErrorVisible('Tu mesa ya tiene varios pedidos esperando. Avisá al mozo o esperá a que los confirmen.')
      }
      if (!esMesa) {
        const porTel = await c.query(
          `select count(*) as n from pedidos p join clientes cl on cl.id = p.cliente_id
            where p.origen = 'carta' and p.estado = 'pendiente'
              and p.creado_en > now() - interval '30 minutes'
              and regexp_replace(cl.telefono, '\\D', '', 'g') = $1`,
          [telefono],
        )
        if (Number(porTel.rows[0].n) >= MAX_PENDIENTES_TELEFONO) {
          throw new ErrorVisible('Ya tenés pedidos esperando confirmación. Escribinos por WhatsApp.')
        }
      }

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

      // 2. Cliente (sólo WhatsApp): se crea por su número. Si ya existe, desde la carta
      //    sólo se completan datos vacíos: nadie puede pisar el nombre o la dirección de otro.
      let clienteId: string | null = null
      if (!esMesa) {
        const cli = await c.query(
          `insert into clientes (telefono, nombre, direccion_default)
           values ($1, nullif($2, ''), nullif($3, ''))
           on conflict (telefono) do update set
             nombre = coalesce(clientes.nombre, excluded.nombre),
             direccion_default = coalesce(clientes.direccion_default, excluded.direccion_default)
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
        `insert into pedidos (cliente_id, canal, modalidad, estado, direccion_entrega, medio_pago, subtotal, descuento, total, notas, mesa, origen)
         values ($1, $2, $3, 'pendiente', nullif($4, ''), $5, $6, 0, $6, $7, $8, 'carta')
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
      // Costo de receta. El stock se descuenta cuando el local lo pasa a cocina,
      // y suma para la fidelización recién cuando se entrega.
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
      waUrl = `https://wa.me/${waLocal}?text=${encodeURIComponent(texto)}`
    }

    revalidatePath('/', 'layout')
    return { ok: true, numero: res.numero, total: res.total, waUrl }
  } catch (err) {
    if (err instanceof ErrorVisible) return { error: err.message }
    return { error: mensajeError(err, 'No se pudo enviar el pedido. Probá de nuevo.') }
  }
}
