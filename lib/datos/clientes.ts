import 'server-only'
import { q, q1 } from '@/lib/db'
import type { ClienteFila } from '@/components/ListaClientes'

export async function listarClientes(): Promise<{ clientes: ClienteFila[]; programaActivo: boolean }> {
  const [clientes, config] = await Promise.all([
    q<ClienteFila>(
      `select cl.id, cl.telefono, cl.nombre, cl.direccion_default, cl.creado_en,
              (select count(*)::int from pedidos p
                where p.cliente_id = cl.id and p.estado <> 'cancelado') as compras,
              (select coalesce(sum(p.total), 0) from pedidos p
                where p.cliente_id = cl.id and p.estado <> 'cancelado') as gastado,
              (select max(p.creado_en) from pedidos p
                where p.cliente_id = cl.id and p.estado <> 'cancelado') as ultima,
              coalesce(v.compras_en_ciclo, 0) as compras_en_ciclo,
              coalesce(v.compras_necesarias, 5) as compras_necesarias,
              (select count(*)::int from cupones c
                where c.cliente_id = cl.id and c.estado = 'disponible') as cupones
         from clientes cl
         left join v_progreso_fidelidad v on v.cliente_id = cl.id
        order by cl.nombre nulls last, cl.telefono`,
    ),
    q1<{ activo: boolean }>('select activo from fidelidad_config where id = 1'),
  ])
  return { clientes, programaActivo: config?.activo ?? false }
}
