import { pesos } from '@/lib/formato'
import KpiCard from '@/components/KpiCard'
import Compras from '@/components/Compras'
import { filtrarCompras, getComprasKpis, getDatosFormCompra } from '@/lib/datos/compras'

export const dynamic = 'force-dynamic'

export default async function ComprasPage({
  searchParams,
}: {
  searchParams: Promise<{ filtro?: string; nueva?: string; proveedor?: string; ver?: string }>
}) {
  const sp = await searchParams
  const filtro = ['no_pagado', 'sin_pagar'].includes(sp.filtro ?? '') ? sp.filtro! : 'todas'
  const [compras, kpis, form] = await Promise.all([
    filtrarCompras(filtro),
    getComprasKpis(),
    getDatosFormCompra(),
  ])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Compras</h1>
        <p className="sub mt-1">Lo que compraste, a qué proveedor y cuánto salió. Al guardarla entra al stock.</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        <KpiCard label="Gastado este mes" value={pesos(kpis.gastado_mes)} hint="compras cargadas" accent="ink" />
        <KpiCard label="No pagado" value={String(kpis.no_pagado)} hint={kpis.no_pagado ? pesos(kpis.deuda) : 'Todo pagado'} accent={kpis.no_pagado ? 'danger' : 'ok'} />
        <KpiCard label="Deuda con proveedores" value={pesos(kpis.deuda)} hint={kpis.proveedores_deuda ? `${kpis.proveedores_deuda} proveedores` : 'Todo pagado'} accent={kpis.deuda ? 'danger' : 'ok'} />
      </div>

      <Compras
        compras={compras}
        filtro={filtro}
        abrirNueva={sp.nueva === '1'}
        proveedorInicial={sp.proveedor ?? null}
        verId={sp.ver ?? null}
        form={form}
      />
    </div>
  )
}
