import React from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import {
  Home,
  LayoutDashboard,
  Calendar,
  Sparkles,
  FileText,
  Lightbulb,
  Image,
  Briefcase,
  Tag,
  BarChart3,
  Megaphone,
  Target,
  Grid3X3,
  Settings,
  Menu,
  X,
  Cloud,
  CloudOff,
  LogOut,
} from 'lucide-react';
import { useAppContext } from '../context/AppContext';

const Layout: React.FC = () => {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const { user, syncStatus, syncConflict, syncNotice, retrySync, resolveSyncConflict, logout } = useAppContext();

  const navItems = [
    { path: '/', label: 'Главная', icon: Home },
    { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { path: '/generate', label: 'Генератор месяца', icon: Sparkles },
    { path: '/calendar', label: 'Календарь', icon: Calendar },
    { path: '/ideas', label: 'Банк идей', icon: Lightbulb },
    { path: '/analytics', label: 'Аналитика', icon: BarChart3 },
    { path: '/paintings', label: 'Мои картины', icon: Image },
    { path: '/services', label: 'Услуги', icon: Briefcase },
    { path: '/offers', label: 'Офферы', icon: Tag },
    { path: '/campaigns', label: 'Кампании', icon: Megaphone },
    { path: '/hooks', label: 'Хуки', icon: Target },
    { path: '/rubrics', label: 'Рубрики', icon: Grid3X3 },
    { path: '/settings', label: 'Настройки', icon: Settings },
    ...(import.meta.env.DEV ? [{ path: '/debug', label: '🐛 Debug', icon: Settings }] : []),
  ];

  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);

  return (
    <div className="app-layout">
      <button className="mobile-menu-btn" onClick={toggleSidebar}>
        {sidebarOpen ? <X size={24} /> : <Menu size={24} />}
      </button>

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <h2>Art Content</h2>
          <p>Planner</p>
        </div>

        <nav className="sidebar-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => setSidebarOpen(false)}
              >
                <Icon size={20} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="account-panel">
          <div className={`sync-state ${syncStatus}`} title="Состояние синхронизации">
            {syncStatus === 'offline' || syncStatus === 'error' ? <CloudOff size={16} /> : <Cloud size={16} />}
            <span>{syncStatus === 'syncing' ? 'Синхронизация…' : syncStatus === 'synced' ? 'Синхронизировано' : syncStatus === 'offline' ? 'Нет сети' : syncStatus === 'error' ? 'Ошибка синхронизации' : 'Локально'}</span>
          </div>
          <div className="account-email" title={user?.email}>{user?.email}</div>
          <button className="account-logout" onClick={() => void logout()}><LogOut size={16} /> Выйти</button>
        </div>
      </aside>

      <main className="main-content">
        {user && syncConflict.length > 0 ? <section className="planner-sync-warning" role="alert">
          <strong>Конфликт синхронизации: {syncConflict.length} совпадающих изменений.</strong>
          <p>Локальные изменения сохранены в очереди. Другие поля будут объединены; выберите, какие значения оставить для конфликтующих полей.</p>
          <div className="planner-toolbar"><button className="btn btn-secondary" onClick={()=>resolveSyncConflict('remote')}>Оставить серверные значения</button><button className="btn btn-primary" onClick={()=>resolveSyncConflict('local')}>Сохранить мои значения</button></div>
        </section> : user && (syncStatus==='error'||syncStatus==='offline') && <section className="planner-sync-warning" role="alert">
          <p>Изменения ещё не подтверждены сервером. Не очищайте данные браузера. При необходимости сделайте экспорт резервной копии.</p><button className="btn btn-secondary" onClick={retrySync}>Повторить синхронизацию</button>
        </section>}
        {syncNotice&&<p className="planner-sync-warning" role="status">{syncNotice}</p>}
        <Outlet />
      </main>
    </div>
  );
};

export default Layout;
