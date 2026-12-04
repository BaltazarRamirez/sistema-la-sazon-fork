'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { agregarLineaTicket, buscarClientes, cambiarLineaTicket, crearVenta, registrarVentaDesdeForm, vaciarTicket, type ClienteCaja, type ResultadoVenta } from '@/app/actions/ventas'
import type { LineaTicket, VistaLinea } from '@/lib/ticket-caja'
import {
  CANALES, CATEGORIAS, MEDIOS_PAGO, MODALIDADES, ORDEN_CATEGORIAS, ESTADO_LABEL,
  labelTamano, precioDe, tamanosDe, type Tamano,
} from '@/lib/catalogo'
import { cantidad as fmtCantidad, fecha, linkWhatsApp, pesos } from '@/lib/formato'
import { describirPremio, mensajeCupon } from '@/lib/premios'
import { Barra, MensajeError } from '@/components/ui'
import EditorHamburguesa from '@/components/EditorHamburguesa'
import EditorPizzita from '@/components/EditorPizzita'
import { precioMods, resumenMods, type AgregadoDef, type ModLinea } from '@/lib/mock/agregados'
import type { LineaRecetaMock } from '@/lib/mock/menu'

export interface ProductoCaja {
  id: string
  categoria: string
  nombre: string
  descripcion: string | null
  precio_simple: number
  precio_doble: number | null
  precio_triple: number | null
}

interface Linea {
  key: string
  producto_id: string
  tamano: Tamano
  cantidad: number
  mods: ModLinea[]
}

type Alcance = Record<string, Partial<Record<string, number | null>>>

export default function PuntoDeVenta({
  productos,
  alcance,
  fidelidad,
  recetas,
  agregadosHamburguesa = [],
  agregadosPizzita = [],
  categoriaInicial,
  armarInicial = null,
  ticket = [],
  lineasTicket = [],
  reemplazar,
  errorInicial = null,
}: {
  productos: ProductoCaja[]
  alcance: Alcance
  fidelidad: { activo: boolean; compras_necesarias: number; mensaje: string | null }
  recetas: Record<string, LineaRecetaMock[]>
  agregadosHamburguesa?: AgregadoDef[]
  agregadosPizzita?: AgregadoDef[]
  categoriaInicial?: string
  armarInicial?: { producto: ProductoCaja; tamano: Tamano } | null
  ticket?: VistaLinea[]
  lineasTicket?: LineaTicket[]
  reemplazar?: number
  errorInicial?: string | null
}) {
  const router = useRouter()
  const categorias = ORDEN_CATEGORIAS.filter(c => productos.some(p => p.categoria === c))
    .concat([...new Set(productos.map(p => p.categoria))].filter(c => !ORDEN_CATEGORIAS.includes(c)))
  const categoria = categoriaInicial && categorias.includes(categoriaInicial) ? categoriaInicial : (categorias[0] ?? 'hamburguesa')
  const [filtro, setFiltro] = useState('')
  const editando = armarInicial

  // cliente
  const [busqueda, setBusqueda] = useState('')
  const [resultados, setResultados] = useState<ClienteCaja[]>([])
  const [buscando, setBuscando] = useState(false)
  const [cliente, setCliente] = useState<ClienteCaja | null>(null)
  const [nuevoCliente, setNuevoCliente] = useState<{ telefono: string; nombre: string } | null>(null)
  const [cuponId, setCuponId] = useState<string | null>(null)

  // datos de la venta
  const [canal, setCanal] = useState('mostrador')
  const [modalidad, setModalidad] = useState('take_away')
  const [mesa, setMesa] = useState<number | null>(null)
  const [medioPago, setMedioPago] = useState('efectivo')
  const [estadoManual, setEstadoManual] = useState<string | null>(null)
  const [direccion, setDireccion] = useState('')
  const [notas, setNotas] = useState('')

  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [resultado, setResultado] = useState<Extract<ResultadoVenta, { ok: true }> | null>(null)

  const porId = useMemo(() => new Map(productos.map(p => [p.id, p])), [productos])
  const estadoAuto = modalidad === 'take_away' && canal === 'mostrador' ? 'entregado' : 'en_preparacion'
  const estado = estadoManual ?? estadoAuto

  // búsqueda de clientes con un pequeño retraso
  useEffect(() => {
    const texto = busqueda.trim()
    if (texto.length < 2) return
    let vigente = true
    const t = setTimeout(async () => {
      setBuscando(true)
      const r = await buscarClientes(texto)
      if (vigente) {
        setResultados(r)
        setBuscando(false)
      }
    }, 250)
    return () => { vigente = false; clearTimeout(t) }
  }, [busqueda])

  const lineaEdit = reemplazar != null ? lineasTicket[reemplazar] : undefined
  const modsInicial: ModLinea[] | undefined = lineaEdit
    ? [
        ...lineaEdit.quita.map(id => ({ insumo_id: id, nombre: '', accion: 'quitar' as const, cobrar: false, precio: 0 })),
        ...lineaEdit.extras.map(e => ({ insumo_id: e.id, nombre: '', accion: 'agregar' as const, cobrar: e.cobrar, precio: 0 })),
      ]
    : undefined

  const total = ticket.reduce((acc, l) => acc + l.precio * l.cantidad, 0)
  const unidades = ticket.reduce((acc, l) => acc + l.cantidad, 0)

  const visibles = productos.filter(p =>
    filtro.trim() ? p.nombre.toLowerCase().includes(filtro.trim().toLowerCase()) : p.categoria === categoria
  )

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-5 items-start pb-24 lg:pb-0">
      {/* ---------------- Productos ---------------- */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2 items-center">
          {categorias.map(c => (
            <Link
              key={c}
              href={`/ventas/nueva?cat=${c}`}
              className={`px-3.5 py-2 rounded-lg text-sm font-medium border transition-colors ${
                categoria === c && !filtro ? 'bg-[var(--gold)]/15 text-[var(--gold)] border-[var(--gold)]/50' : 'bg-[var(--paper-card)] border-[var(--paper-line)] text-[var(--ink-soft)] hover:text-[var(--gold)]'
              }`}
            >
              {CATEGORIAS[c]?.label ?? c}
            </Link>
          ))}
          <input
            value={filtro}
            onChange={e => setFiltro(e.target.value)}
            placeholder="Buscar producto..."
            className="input flex-1 min-w-[160px] max-w-[260px]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {visibles.map(p => {
            const tamanos = tamanosDe(p.categoria).filter(t => precioDe(p, t) != null)
            return (
              <div key={p.id} className="card p-3.5">
                <p className="font-semibold text-[15px] text-[var(--ink)] leading-tight">{p.nombre}</p>
                {p.descripcion && <p className="text-xs text-[var(--ink-soft)] mt-0.5 line-clamp-1">{p.descripcion}</p>}
                <div className={`grid gap-2 mt-3 ${tamanos.length === 3 ? 'grid-cols-3' : tamanos.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {tamanos.map(t => {
                    const quedan = alcance[p.id]?.[t]
                    const enCarrito = ticket.filter(l => l.producto_id === p.id && l.tamano === t).reduce((a, l) => a + l.cantidad, 0)
                    const restante = quedan == null ? null : quedan - enCarrito
                    const arma = p.categoria === 'hamburguesa' || p.categoria === 'pizzita'
                    const clase = `relative rounded-lg border px-2 py-2.5 text-center transition-colors active:scale-[0.98] ${
                      enCarrito > 0
                        ? 'border-[var(--ember)] bg-[color-mix(in_srgb,var(--ember)_8%,var(--paper-card))]'
                        : 'border-[var(--paper-line)] bg-[var(--paper)] hover:border-[var(--ember)]'
                    }`
                    const cuerpo = (
                      <>
                        <span className="block text-[13px] font-semibold text-[var(--ink)]">{labelTamano(p.categoria, t)}</span>
                        <span className="block text-xs text-[var(--ink-soft)] tabular">{pesos(precioDe(p, t))}</span>
                        {restante != null && restante <= 5 && (
                          <span className={`block text-[10.5px] font-semibold mt-0.5 ${restante <= 0 ? 'text-[var(--danger)]' : 'text-[var(--warn)]'}`}>
                            {restante <= 0 ? 'Sin stock' : `Quedan ${restante}`}
                          </span>
                        )}
                        {enCarrito > 0 && (
                          <span className="absolute -top-2 -right-2 min-w-[20px] h-5 px-1 rounded-full bg-[var(--ember)] text-white text-[11px] font-bold flex items-center justify-center">
                            {enCarrito}
                          </span>
                        )}
                      </>
                    )
                    return arma ? (
                      <Link
                        key={t}
                        href={`/ventas/nueva?cat=${p.categoria}&armar=${p.id}&tamano=${t}`}
                        className={clase}
                      >
                        {cuerpo}
                      </Link>
                    ) : (
                      <form key={t} action={agregarLineaTicket}>
                        <input type="hidden" name="producto_id" value={p.id} />
                        <input type="hidden" name="tamano" value={t} />
                        <input type="hidden" name="cat" value={categoria} />
                        <button type="submit" className={`${clase} w-full`}>
                          {cuerpo}
                        </button>
                      </form>
                    )
                  })}
                </div>
              </div>
            )
          })}
          {visibles.length === 0 && <p className="sub col-span-full py-6 text-center">No hay productos que coincidan.</p>}
        </div>
      </div>

      {/* ---------------- Ticket ---------------- */}
      <div id="ticket" className="card lg:sticky lg:top-6">
        <div className="card-head">
          <h2 className="h2">Ticket</h2>
          {ticket.length > 0 && (
            <form action={vaciarTicket}>
              <input type="hidden" name="cat" value={categoria} />
              <button type="submit" className="text-xs text-[var(--ink-soft)] hover:text-[var(--danger)]">Vaciar</button>
            </form>
          )}
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* líneas */}
          {ticket.length === 0 ? (
            <p className="text-sm text-[var(--ink-soft)] text-center py-3">Todavía no cargaste productos.</p>
          ) : (
            <ul className="space-y-2">
              {ticket.map((l, i) => (
                  <li key={`${l.producto_id}-${l.tamano}-${i}`} className="flex items-start gap-2">
                    <div className="flex items-center border border-[var(--paper-line)] rounded-md mt-0.5">
                      <form action={cambiarLineaTicket}>
                        <input type="hidden" name="cat" value={categoria} />
                        <input type="hidden" name="idx" value={String(i)} />
                        <input type="hidden" name="delta" value="-1" />
                        <button type="submit" className="w-7 h-7 text-[var(--ink-soft)] hover:text-[var(--ink)]" aria-label="Uno menos">−</button>
                      </form>
                      <span className="w-6 text-center text-sm font-semibold tabular">{l.cantidad}</span>
                      <form action={cambiarLineaTicket}>
                        <input type="hidden" name="cat" value={categoria} />
                        <input type="hidden" name="idx" value={String(i)} />
                        <input type="hidden" name="delta" value="1" />
                        <button type="submit" className="w-7 h-7 text-[var(--ink-soft)] hover:text-[var(--ink)]" aria-label="Uno más">+</button>
                      </form>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-[var(--ink)] truncate">{l.nombre}</p>
                      <p className="text-[11px] text-[var(--ink-soft)]">
                        {labelTamano(l.categoria, l.tamano)}
                        {l.resumen ? ` · ${l.resumen}` : ''}
                      </p>
                      {(l.categoria === 'hamburguesa' || l.categoria === 'pizzita') && (
                        <Link
                          href={`/ventas/nueva?cat=${l.categoria}&armar=${l.producto_id}&tamano=${l.tamano}&reemplazar=${i}`}
                          className="text-[11px] link mt-0.5"
                        >
                          Editar armado
                        </Link>
                      )}
                    </div>
                    <span className="text-sm tabular">{pesos(l.precio * l.cantidad)}</span>
                  </li>
              ))}
            </ul>
          )}

          <form action={registrarVentaDesdeForm} className="border-t border-[var(--paper-line)] pt-4 space-y-3">
            <input type="hidden" name="cat" value={categoria} />
            <div>
              <p className="label">Cliente</p>
              <div className="grid grid-cols-1 gap-2">
                <input name="telefono" inputMode="tel" placeholder="WhatsApp (opcional)" className="input input-sm" />
                <input name="nombre" placeholder="Nombre (opcional)" className="input input-sm" />
              </div>
              <p className="text-[11px] text-[var(--ink-soft)] mt-1">
                Si cargás el WhatsApp, la compra suma a su premio{fidelidad.activo ? ` (cada ${fidelidad.compras_necesarias} compras)` : ''}.
              </p>
            </div>
            <div>
              <p className="label">Canal</p>
              <select name="canal" defaultValue="mostrador" className="input input-sm">
                {Object.entries(CANALES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div>
              <p className="label">Modalidad</p>
              <select name="modalidad" defaultValue="take_away" className="input input-sm">
                {Object.entries(MODALIDADES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div>
              <p className="label">Mesa</p>
              <select name="mesa" defaultValue="" className="input input-sm">
                <option value="">Sin mesa · take away o delivery</option>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(n => <option key={n} value={n}>Mesa {n}</option>)}
              </select>
            </div>
            <input name="direccion" placeholder="Dirección, si es delivery" className="input" />
            <div>
              <p className="label">Pago</p>
              <select name="medio_pago" defaultValue="efectivo" className="input input-sm">
                {Object.entries(MEDIOS_PAGO).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <input name="notas" placeholder="Notas (sin cebolla, timbre 2B...)" className="input" />
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--ink-soft)]">Queda como</span>
              <select name="estado" defaultValue="entregado" className="input input-sm w-auto">
                {['entregado', 'en_preparacion', 'pendiente'].map(e => <option key={e} value={e}>{ESTADO_LABEL[e]}</option>)}
              </select>
            </div>
            <div className="border-t border-[var(--paper-line)] pt-3 space-y-1 text-sm">
              <p className="flex justify-between text-lg font-bold"><span>Total</span><span className="tabular">{pesos(total)}</span></p>
            </div>
            <MensajeError error={errorInicial || error} />
            <button type="submit" className="btn btn-ember w-full py-3 text-base" disabled={ticket.length === 0}>
              Registrar venta · {pesos(total)}
            </button>
          </form>
        </div>
      </div>

      {ticket.length > 0 && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--char)] px-4 py-3 flex items-center justify-between gap-3">
          <span className="text-white text-sm">{unidades} {unidades === 1 ? 'producto' : 'productos'} · <b className="tabular">{pesos(total)}</b></span>
          <a href="#ticket" className="btn btn-ember btn-sm">Ver ticket y cobrar</a>
        </div>
      )}

      {editando?.producto.categoria === 'hamburguesa' && (
        <EditorHamburguesa
          producto={editando.producto}
          tamano={editando.tamano}
          receta={recetas[editando.producto.id] ?? []}
          inicial={modsInicial}
          agregados={agregadosHamburguesa}
          onClose={() => {}}
          onConfirm={() => {}}
          accion={agregarLineaTicket}
          cat={categoria}
          reemplazar={reemplazar}
          totalResto={total - (reemplazar != null && ticket[reemplazar] ? ticket[reemplazar].precio * ticket[reemplazar].cantidad : 0)}
        />
      )}
      {editando?.producto.categoria === 'pizzita' && (
        <EditorPizzita
          producto={editando.producto}
          tamano={editando.tamano}
          receta={recetas[editando.producto.id] ?? []}
          inicial={modsInicial}
          agregados={agregadosPizzita}
          onClose={() => {}}
          onConfirm={() => {}}
          accion={agregarLineaTicket}
          cat={categoria}
          reemplazar={reemplazar}
          totalResto={total - (reemplazar != null && ticket[reemplazar] ? ticket[reemplazar].precio * ticket[reemplazar].cantidad : 0)}
        />
      )}
    </div>
  )
}

function Opciones({ label, valor, opciones, onChange }: { label: string; valor: string; opciones: Record<string, string>; onChange: (v: string) => void }) {
  return (
    <div>
      <p className="label">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(opciones).map(([v, l]) => (
          <button
            key={v}
            onClick={() => onChange(v)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
              valor === v ? 'bg-[var(--gold)]/15 text-[var(--gold)] border-[var(--gold)]/50' : 'border-[var(--paper-line)] text-[var(--ink-soft)] hover:text-[var(--gold)]'
            }`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

function VentaRegistrada({
  resultado,
  plantilla,
  onNueva,
}: {
  resultado: Extract<ResultadoVenta, { ok: true }>
  plantilla: string | null
  onNueva: () => void
}) {
  const g = resultado.cuponGanado
  const premio = g ? describirPremio(g) : ''
  const wa = g
    ? linkWhatsApp(g.cliente_telefono, mensajeCupon(plantilla, { nombre: g.cliente_nombre, compras: g.compras, premio, codigo: g.codigo, vence_en: g.vence_en }))
    : null

  return (
    <div className="max-w-xl mx-auto space-y-4">
      <div className="card p-6 text-center">
        <p className="eyebrow">Venta #{resultado.numero} registrada</p>
        <p className="font-display text-[40px] font-semibold tabular mt-1">{pesos(resultado.total)}</p>
        <p className="sub">El stock ya se descontó según la receta de cada producto.</p>
      </div>

      {g && (
        <div className="card p-5 border-[var(--ok)] bg-[var(--ok-bg)]">
          <p className="font-display text-[19px] font-semibold text-[var(--ok)]">
            {g.cliente_nombre?.split(' ')[0] ?? 'El cliente'} ganó su premio por {g.compras} compras
          </p>
          <p className="text-sm mt-1">{premio}</p>
          <p className="text-sm mt-2">
            Código <b className="tabular tracking-wider">{g.codigo}</b>
            {g.vence_en ? ` · vale hasta el ${fecha(g.vence_en)}` : ''}
          </p>
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" className="btn btn-primary mt-3">Avisarle por WhatsApp</a>
          )}
        </div>
      )}

      {resultado.alertas.length > 0 && (
        <div className="card p-5 border-[var(--warn)]/40 bg-[var(--warn-bg)]">
          <p className="text-sm font-semibold text-[var(--warn)]">Stock bajo el mínimo</p>
          <ul className="mt-1.5 space-y-0.5 text-sm">
            {resultado.alertas.map(a => (
              <li key={a.nombre}>
                {a.nombre}: quedan {fmtCantidad(a.stock_actual, a.unidad)} (mínimo {fmtCantidad(a.stock_minimo, a.unidad)})
              </li>
            ))}
          </ul>
          <Link href="/compras?nueva=1" className="link text-sm mt-2 inline-block">Cargar una compra →</Link>
        </div>
      )}

      <div className="flex gap-2 justify-center">
        <button onClick={onNueva} className="btn btn-ember px-6">Nueva venta</button>
        <Link href="/ventas?vista=lista&periodo=hoy" className="btn">Ver ventas</Link>
      </div>
    </div>
  )
}
