# SuminiApp — Frontend

Aplicación SPA construida con **React 19**, **Vite 8** y **React Router 7** para la consola interna de compras/depósito y el portal público de agendamiento de proveedores.

Para la documentación completa de arquitectura, API, variables del backend y migraciones de Supabase, consultá el [README principal](../README.md).

## Rutas principales

- `/ordenes` — Listado de Órdenes de Compra con filtros por estado, rango de fechas, búsqueda, paginación y modales de gestión/recepción/historial.
- `/calendario` — Grilla semanal de turnos con filtrado y confirmación rápida.
- `/catalogos` — Administración de proveedores, productos/SKUs y stock actual.
- `/configuracion` — Configuración de días hábiles, horarios y cupos por hora.
- `/usuarios` — ABM de usuarios, roles y permisos dinámicos.
- `/agendar/:token` — Portal público de proveedores para reservar o reprogramar turnos.

## Configuración y scripts

1. Copiá `.env.example` a `.env` y definí `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` y `VITE_API_URL`.
2. Instalá dependencias y ejecutá:

```bash
npm install
npm run dev      # Servidor de desarrollo (http://localhost:5173)
npm run lint     # Verificación ESLint
npm run build    # Compilación de producción en dist/
npm run preview  # Vista previa local del build
```
