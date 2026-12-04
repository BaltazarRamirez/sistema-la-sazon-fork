-- ============================================================================
-- Sólo para la base LOCAL (supabase start / supabase db reset). No va a producción.
-- ============================================================================

-- Usuario de prueba del panel: demo@lasazon.com / lasazon2026
insert into usuarios (email, nombre, password_hash)
values ('demo@lasazon.com', 'Demo', '$2b$10$AXZAvaXNXw/noGJPDJSD9uadNVqUtpk5Nb3PNXdeHtRPixREVCUNS')
on conflict (email) do nothing;

-- Usuarios de prueba por rol (misma contraseña local): cajero@lasazon.com y cocina@lasazon.com
insert into usuarios (email, nombre, password_hash, rol)
values ('cajero@lasazon.com', 'Caja Demo', '$2b$10$AXZAvaXNXw/noGJPDJSD9uadNVqUtpk5Nb3PNXdeHtRPixREVCUNS', 'cajero'),
       ('cocina@lasazon.com', 'Cocina Demo', '$2b$10$AXZAvaXNXw/noGJPDJSD9uadNVqUtpk5Nb3PNXdeHtRPixREVCUNS', 'cocina')
on conflict (email) do nothing;

-- Contraseña local del rol del panel (en producción se define a mano, nunca acá).
alter role app_lasazon with password 'app_lasazon_local';
