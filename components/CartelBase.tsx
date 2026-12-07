// Cartel que indica contra qué base trabaja el panel en desarrollo: la local de la Mac o la oficial en la nube.
// En producción (Vercel) no se muestra.
export default function CartelBase() {
  if (process.env.NODE_ENV === 'production') return null
  const url = process.env.DATABASE_URL ?? ''
  const local = /localhost|127\.0\.0\.1/.test(url)
  return local ? (
    <div className="fixed bottom-3 right-3 z-50 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900 ring-1 ring-amber-300 shadow-sm">
      Base local · pruebas
    </div>
  ) : (
    <div className="fixed bottom-3 right-3 z-50 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white shadow-sm">
      Base OFICIAL · datos reales
    </div>
  )
}
