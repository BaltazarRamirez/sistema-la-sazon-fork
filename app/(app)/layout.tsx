import Sidebar from '@/components/Sidebar'
import CartelBase from '@/components/CartelBase'
import { verifySession } from '@/lib/dal'
import { q1 } from '@/lib/db'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const sesion = await verifySession()
  const fila = await q1<{ stock_bajo: number; compras: number; ventas: number }>(`
    select
      (select count(*) from insumos where activo and stock_actual <= stock_minimo) as stock_bajo,
      (select count(*) from compras where estado = 'recibida' and not pagada) as compras,
      (select count(*) from pedidos where estado in ('pendiente','en_preparacion','en_camino')) as ventas
  `)
  const contadores = {
    stockBajo: Number(fila?.stock_bajo ?? 0),
    comprasSinPagar: Number(fila?.compras ?? 0),
    ventasEnCurso: Number(fila?.ventas ?? 0),
  }

  return (
    <div className="min-h-screen md:flex">
      <Sidebar contadores={contadores} usuario={{ nombre: sesion.nombre, email: sesion.email, rol: sesion.rol }} />
      <main className="flex-1 min-w-0 px-4 py-6 md:px-9 md:py-9">
        <div className="max-w-6xl mx-auto anim-fade-in">
          {children}
        </div>
      </main>
      <CartelBase />
    </div>
  )
}
