import type { Metadata } from 'next'
import { verifySession } from '@/lib/dal'
import { pedidosCocina } from '@/lib/datos/cocina'
import PantallaCocina from '@/components/PantallaCocina'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Cocina · La Sazón' }

export default async function CocinaPage() {
  const { rol } = await verifySession()
  const pedidos = await pedidosCocina()
  return <PantallaCocina inicial={pedidos} soloCocina={rol === 'cocina'} />
}
