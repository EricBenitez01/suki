import {
  Home, TrendingUp, Package2, Bell, Calculator, Boxes, ShoppingBag, Store,
  History, Settings, BarChart3, ScanSearch,
} from 'lucide-react'

const NAV_TOP = [
  { id: 'margen', Icon: TrendingUp, label: 'Centro de Margen' },
]

const NAV_ANALYSIS = [
  { id: 'productos', Icon: Package2, label: 'Productos' },
  { id: 'plmensual', Icon: BarChart3, label: 'Período' },
  { id: 'alertas',   Icon: Bell,     label: 'Alertas' },
  { id: 'cazador',   Icon: ScanSearch, label: 'Cazador de productos' },
]

const NAV_ITEMS = [
  { id: 'cotizador',    Icon: Calculator, label: 'Cotizador de flete' },
  { id: 'importaciones',Icon: Boxes,      label: 'Importaciones' },
  { id: 'catalogo',     Icon: ShoppingBag,label: 'Catálogo' },
  { id: 'meli',         Icon: Store,      label: 'ML Publicaciones' },
]

const NAV_BOTTOM = [
  { id: 'historial', Icon: History, label: 'Historial' },
]

const NAV_FOOTER = [
  { id: 'ajustes', Icon: Settings, label: 'Ajustes' },
]

function NavBtn({ item, active, onChangeView }) {
  const { Icon } = item
  return (
    <button
      className={`nav-item ${active ? 'active' : ''}`}
      onClick={() => !item.soon && onChangeView(item.id)}
      disabled={item.soon}
      title={item.soon ? 'Próximamente' : item.label}
    >
      <span className="nav-item-icon">
        <Icon size={18} strokeWidth={2} />
      </span>
      <span className="nav-item-label">{item.label}</span>
      {item.soon && <span className="nav-item-badge">soon</span>}
    </button>
  )
}

export default function SideNav({ view, onChangeView, isOpen, onClose }) {
  const handleNav = (id) => {
    onChangeView(id)
    onClose?.()
  }

  return (
    <>
      <div className={`nav-overlay ${isOpen ? 'active' : ''}`} onClick={onClose} />
      <nav className={`side-nav ${isOpen ? 'mobile-open' : ''}`}>
        {NAV_TOP.map(item => (
          <NavBtn key={item.id} item={item} active={view === item.id} onChangeView={handleNav} />
        ))}

        <div className="nav-sep" />
        <div className="nav-section-label">Análisis</div>
        {NAV_ANALYSIS.map(item => (
          <NavBtn key={item.id} item={item} active={view === item.id} onChangeView={handleNav} />
        ))}

        <div className="nav-sep" />
        <div className="nav-section-label">Herramientas</div>

        {NAV_ITEMS.map(item => (
          <NavBtn key={item.id} item={item} active={view === item.id} onChangeView={handleNav} />
        ))}

        <div className="nav-sep" />

        {NAV_BOTTOM.map(item => (
          <NavBtn key={item.id} item={item} active={view === item.id} onChangeView={handleNav} />
        ))}

        <div style={{ marginTop: 'auto' }} />
        <div className="nav-sep" />

        {NAV_FOOTER.map(item => (
          <NavBtn key={item.id} item={item} active={view === item.id} onChangeView={handleNav} />
        ))}
      </nav>
    </>
  )
}
