# Implementation Plan: API Status Tracker

## Overview

Convert the feature design into a series of prompts for a code-generation LLM that will implement each step with incremental progress. Make sure that each prompt builds on the previous prompts, and ends with wiring things together. There should be no hanging or orphaned code that isn't integrated into a previous step. Focus ONLY on tasks that involve writing, modifying, or testing code.

The implementation uses **TypeScript** with **Preact + Vite** as the framework and bundler, **fast-check** for property-based tests, **Vitest** for unit tests, and **Playwright** for end-to-end tests. The application is a static SPA with no backend; all logic runs in the browser.

Tasks are ordered to build the pure-domain core first (types, persistence, hashing, scrubbing, parsing, merging), then the UI shell, then wire everything together. Property tests are placed close to the code they validate so regressions surface early.

## Tasks

- [x] 1. Set up project structure, tooling and core types
  - [x] 1.1 Initialize Vite + Preact + TypeScript project skeleton
    - Create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.tsx`
    - Add scripts for `dev`, `build`, `preview`, `test`, `test:e2e`
    - Configure strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
    - _Requirements: 1.1, 9.1, 9.2_

  - [x] 1.2 Configure testing frameworks
    - Install and configure Vitest, fast-check, axe-core, Playwright
    - Add `vitest.config.ts` with jsdom environment
    - Add `playwright.config.ts` with Chromium, Firefox, WebKit projects
    - Create `src/test/setup.ts` with global test helpers
    - _Requirements: 9.1_

  - [x] 1.3 Define core domain types in `src/domain/types.ts`
    - Define `HttpMethod`, `Estado`, `Entorno_Tracking`
    - Define `Endpoint`, `ColeccionInterna`, `CarpetaArbol`
    - Define `EstadoEntrada`, `EstadosMap`, key composer `keyOf(endpointId, env)`
    - Define error code unions: `CodigoErrorImport`, `CodigoErrorEstados`
    - Define `ResultadoImportacionColeccion`, `ResultadoImportacionEstados`
    - _Requirements: 2.1, 3.1, 3.2, 5.1, 5.3, 6.4, 8.1_

- [x] 2. Implement Persistencia_Local adapter
  - [x] 2.1 Implement `LocalStore` in `src/domain/localStore.ts`
    - `loadEstados()`, `saveEstados()`, `replaceEstados()`, `clearEstados()`, `isAvailable()`
    - Schema keys: `apiTracker:version`, `apiTracker:estados`, `apiTracker:huerfanos`, `apiTracker:coleccionMeta`
    - Wrap `setItem` in try/catch capturing `QuotaExceededError` / `NS_ERROR_DOM_QUOTA_REACHED`
    - Emit `cuotaAgotada` event on quota / unavailability
    - _Requirements: 1.4, 6.1, 6.2, 6.8, 6.10, 8.7_

  - [ ]* 2.2 Write property test for LocalStore round-trip in `src/domain/localStore.property.test.ts`
    - **Property 1: Round-trip de Estados a través de Persistencia_Local**
    - **Validates: Requirements 1.4, 6.2**
    - Use `arbEstadosMap` generator; assert `loadEstados(saveEstados(M)) === M` field-by-field

  - [ ]* 2.3 Write unit tests for quota and unavailability in `src/domain/localStore.test.ts`
    - Mock `setItem` to throw `QuotaExceededError`; assert event emitted, no partial state
    - Mock `localStorage` undefined; assert `isAvailable()` returns false
    - _Requirements: 6.10_

- [x] 3. Implement Endpoint_ID Hasher
  - [x] 3.1 Implement `Hasher` in `src/domain/hasher.ts`
    - `ensureEndpointId({ _id?, method, url, folderPath })`
    - If `_id` non-empty after `trim` → return `_id`; else compute SHA-256 via `crypto.subtle.digest` of canonical string `method.toUpperCase() + '\n' + url + '\n' + folderPath.join('/')`, take first 16 bytes, hex-encode, prefix with `gen_`
    - _Requirements: 3.1, 3.2_

  - [ ]* 3.2 Write property test for Hasher determinism in `src/domain/hasher.property.test.ts`
    - **Property 4: Determinismo del Endpoint_ID**
    - **Validates: Requirements 3.1, 3.2**
    - Generate `(method, url, folderPath)` tuples; assert two invocations return identical IDs; for non-empty `_id`, assert literal pass-through

- [x] 4. Implement Scrubber for sensitive data
  - [x] 4.1 Implement `extraerCamposSeguros` in `src/domain/scrubber.ts`
    - Build a fresh literal `{ name, method, url, folderPath, _id? }`; never use `Object.assign` over raw input
    - Return `null` if input is not a plain object or any required field is wrong type
    - _Requirements: 8.1, 8.2, 8.3_

  - [x] 4.2 Implement `enmascararVariablesSensibles` in `src/domain/scrubber.ts`
    - Match `{{ var }}` with optional whitespace; if `var.toLowerCase()` contains any of `token | password | secret | key | auth | credential | bearer`, replace with literal `{{oculto}}`
    - Preserve all other variables and surrounding URL text unchanged; never evaluate
    - _Requirements: 8.4, 8.5_

  - [ ]* 4.3 Write property test for sensitive-data isolation in `src/domain/scrubber.property.test.ts`
    - **Property 9: Aislamiento de datos sensibles**
    - **Validates: Requirements 8.1, 8.2, 8.6, 8.7**
    - Generate Insomnia v4 exports with unique marker strings in `headers`, `body`, `authentication`, `parameters`, `environment`; assert markers absent in `ColeccionInterna`, `localStorage`, exported Estados, CSV, JSON

  - [ ]* 4.4 Write property test for variable masking in `src/domain/scrubber.property.test.ts`
    - **Property 10: Enmascarado de variables sensibles en URL**
    - **Validates: Requirements 8.4, 8.5**
    - Generate URLs with mixed `arbVarSensible` / `arbVarBenigna`; assert selective replacement and literal preservation

- [ ] 5. Implement Importador_Coleccion
  - [x] 5.1 Implement file validation in `src/domain/importadorColeccion.ts`
    - Size check `> 50 MB` → `TAMANO_EXCEDIDO`
    - Read with `FileReader.readAsText` UTF-8; failure → `LECTURA_LOCAL_FALLO`
    - `JSON.parse` failure → `JSON_INVALIDO`
    - `_type !== 'export' || __export_format !== 4` → `FORMATO_NO_INSOMNIA_V4`
    - _Requirements: 1.7, 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 5.2 Implement folder-tree resolution and request extraction in `src/domain/importadorColeccion.ts`
    - Index `resources` by `_id`; classify `request`, `request_group`, ignore others
    - Resolve `folderPath` by walking `parentId`, with cycle detection and depth limit 50
    - Build `CarpetaArbol` preserving hierarchical structure
    - _Requirements: 2.6, 2.8_

  - [x] 5.3 Integrate Scrubber + Hasher and assemble `ColeccionInterna`
    - For each request: call `extraerCamposSeguros`; if `null` and reason is sensitive-data exposure → cancel with `DATOS_SENSIBLES_NO_EXCLUIDOS`
    - Skip requests missing `method` or `url`, count and emit advertencia
    - Call `ensureEndpointId` for each surviving request
    - 0 endpoints → `SIN_ENDPOINTS`
    - _Requirements: 2.7, 2.9, 2.12, 8.1, 8.2, 8.3_

  - [ ]* 5.4 Write property test for collection import fidelity in `src/domain/importadorColeccion.property.test.ts`
    - **Property 2: Fidelidad del Importador_Coleccion**
    - **Validates: Requirements 2.1, 2.6, 2.8, 2.12**
    - Generate `arbInsomniaV4Export` with N well-formed requests; assert resulting `ColeccionInterna` has exactly N endpoints with matching `nombre`, `metodo`, `url`, `folderPath`

  - [ ]* 5.5 Write property test for v4 validation in `src/domain/importadorColeccion.property.test.ts`
    - **Property 3: Validación de archivos Insomnia v4**
    - **Validates: Requirements 2.4, 2.5**
    - Generate arbitrary strings and arbitrary objects; assert `JSON_INVALIDO` and `FORMATO_NO_INSOMNIA_V4` codes returned correctly

  - [ ]* 5.6 Write unit tests for size/empty/cancellation paths in `src/domain/importadorColeccion.test.ts`
    - 50 MB+1-byte file → `TAMANO_EXCEDIDO`
    - Empty `resources` → `SIN_ENDPOINTS`
    - Sensitive-data exposure → `DATOS_SENSIBLES_NO_EXCLUIDOS`, parcial discarded
    - _Requirements: 2.3, 2.9, 8.3_

- [ ] 6. Implement OrphanDetector and reimport merging
  - [ ] 6.1 Implement `OrphanDetector` in `src/domain/orphanDetector.ts`
    - `detectarHuerfanos(estadosPrevios, nuevaColeccion)` returns `{ conservados, huerfanos }`
    - Synchronous Set-based partition over `endpointId`
    - _Requirements: 3.4, 3.5_

  - [ ] 6.2 Implement reimport merge logic in `src/domain/mergeEstados.ts`
    - Deep-clone `estadosPrevios`; preserve `status`, `nota`, `timestamp` for surviving `endpointId`s atomically
    - On any error during merge, discard the clone and return original unchanged
    - Provide `eliminarHuerfanos` and `conservarHuerfanos` operations
    - _Requirements: 3.3, 3.6, 3.7, 3.8, 3.9, 3.12_

  - [ ]* 6.3 Write property test for orphan partition in `src/domain/orphanDetector.property.test.ts`
    - **Property 6: Partición correcta de huérfanos**
    - **Validates: Requirements 3.4, 3.5, 3.6, 3.12**
    - Generate `(arbEstadosMap, arbColeccion)`; assert set equality and idempotence of elimination

  - [ ]* 6.4 Write property test for atomic state preservation in `src/domain/mergeEstados.property.test.ts`
    - **Property 5: Preservación atómica de Estados sobrevivientes a reimportación**
    - **Validates: Requirements 3.3, 3.7, 3.8**
    - For shared `endpointId`s, assert `status`, `nota`, `timestamp` identical to prior even when `metodo`, `url`, `folderPath` change

- [ ] 7. Checkpoint - Ensure all domain-core tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Implement Estados update operations
  - [x] 8.1 Implement `updateEstado` and `updateNota` in `src/domain/estadosUpdates.ts`
    - `updateEstado(M, endpointId, env, status)` returns new map with updated entry and ISO 8601 UTC timestamp; all other keys identical references
    - `updateNota(M, endpointId, env, nota)` rejects when `nota.length > 500` and returns original map plus error
    - _Requirements: 5.1, 5.2, 5.3, 5.7, 5.8, 5.9, 5.10_

  - [ ]* 8.2 Write property test for change locality in `src/domain/estadosUpdates.property.test.ts`
    - **Property 7: Localidad de cambios de Estado y nota**
    - **Validates: Requirements 5.1, 5.2, 5.7, 5.8, 5.10**
    - Assert only the targeted `(endpointId, env)` key changes; ISO 8601 UTC timestamp updated

  - [ ]* 8.3 Write property test for atomicity under failure in `src/domain/estadosUpdates.property.test.ts`
    - **Property 8: Atomicidad ante fallos**
    - **Validates: Requirements 3.9, 5.11, 7.8**
    - Inject failures during merge/save/export; assert observable state equals prior state

- [ ] 9. Implement Importador_Estados
  - [ ] 9.1 Implement validation in `src/domain/importadorEstados.ts`
    - Read UTF-8; `JSON.parse` failure → `JSON_INVALIDO`
    - Validate each entry has `endpointId`, `environment ∈ {produccion, local}`, `status ∈ {funcionando, fallando, parcial}` → otherwise `FORMATO_INESPERADO`
    - Build and return `EstadosMap`
    - _Requirements: 6.5, 6.6_

  - [ ] 9.2 Wire `Importador_Estados` to `LocalStore.replaceEstados` in `src/app/importEstadosFlow.ts`
    - On success: call `replaceEstados(estados)`; on failure: keep current state
    - _Requirements: 6.4_

  - [ ]* 9.3 Write property test for Estados export/import round-trip in `src/domain/importadorEstados.property.test.ts`
    - **Property 11: Round-trip de Estados vía exportación/importación**
    - **Validates: Requirements 6.3, 6.4, 6.11, 7.4, 7.5**
    - Generate `arbEstadosMap`; serialize via export; import via `Importador_Estados`; assert field-by-field equality

- [ ] 10. Implement Reporter (CSV/JSON exports)
  - [ ] 10.1 Implement CSV generator in `src/domain/reporter.ts`
    - Headers: `nombre, metodo, url, estado_produccion, estado_local, nota, ultimo_cambio_iso`
    - RFC 4180 escape: wrap fields containing `,`, `"`, `\n` in double quotes; escape `"` as `""`
    - UTF-8 with optional BOM
    - _Requirements: 7.1, 7.7_

  - [ ] 10.2 Implement JSON report generator in `src/domain/reporter.ts`
    - Emit `{ version, exportadoEn, filtros, endpoints: [...] }` with `endpointId` and ISO 8601 timestamps
    - Empty filter result → `endpoints: []`
    - _Requirements: 7.2, 7.4, 7.7_

  - [ ] 10.3 Implement filter logic in `src/domain/reporter.ts`
    - `aplicarFiltro(coleccion, estados, filtro)` selects endpoints whose status in selected `entornos` matches selected `estados`
    - _Requirements: 7.3_

  - [ ] 10.4 Implement Blob download mechanism in `src/app/downloadReport.ts`
    - Build full Blob in memory; create `URL.createObjectURL`; trigger `<a download>` click; revoke URL in `finally`
    - On error: discard Blob, do not modify model, surface failure message
    - _Requirements: 7.6, 7.8_

  - [ ]* 10.5 Write property test for report fidelity and filtering in `src/domain/reporter.property.test.ts`
    - **Property 12: Fidelidad y filtrado del Reporte**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.7**
    - Generate `(arbColeccion, arbEstadosMap, arbFiltroReporte)`; assert one entry per matching endpoint; required fields present; empty result yields headers-only CSV / empty-array JSON

- [ ] 11. Checkpoint - Ensure all import/export and domain tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Implement UI shell (welcome, banner, app skeleton)
  - [ ] 12.1 Implement Welcome screen in `src/ui/Welcome.tsx`
    - Show instructions, accepted format text, and "Importar coleccion" button
    - Render also when imported collection has 0 extractable endpoints with message "La coleccion cargada no contiene endpoints"
    - _Requirements: 4.7, 4.13_

  - [ ] 12.2 Implement quota banner in `src/ui/QuotaBanner.tsx`
    - Fixed top, non-dismissible; descriptive text + "Exportar estados ahora" action
    - Subscribes to `cuotaAgotada` event from `LocalStore`
    - _Requirements: 6.10_

  - [ ] 12.3 Implement app shell in `src/ui/App.tsx`
    - Compose Welcome / Tablero / Detalle / Banner / Diálogos based on app state
    - Provide top-level state store (signal/context) for `coleccion`, `estados`, `huerfanos`, `busqueda`
    - _Requirements: 4.7, 9.6_

- [ ] 13. Implement Tablero (board view)
  - [ ] 13.1 Render endpoint table grouped by carpeta in `src/ui/Tablero.tsx`
    - Columns: nombre, método, URL (passed through `enmascararVariablesSensibles`), Estado producción, Estado local
    - Carpetas as collapsible sections, expanded on initial load
    - Icons: `funcionando → ✅`, `fallando → ❌`, `parcial → ⚠️`, sin estado → `—`
    - Each Estado icon paired with `aria-label` text
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 8.4, 8.5, 9.5, 9.7_

  - [ ] 13.2 Implement Estado controls with optimistic updates in `src/ui/EstadoControl.tsx`
    - On click: update visual indicator within 100 ms; dispatch `updateEstado`; persist via `LocalStore.saveEstados`
    - On save failure or 500 ms timeout: revert visual, status, timestamp; show error
    - _Requirements: 5.4, 5.5, 5.6, 5.11, 9.3, 9.4_

  - [ ] 13.3 Implement search filter with debounce in `src/ui/BusquedaInput.tsx`
    - Max 200 characters; debounce 200 ms; case-insensitive substring match against `nombre`, `URL`, `método`
    - Empty result → "No se encontraron endpoints que coincidan con la busqueda"
    - Update list within 300 ms
    - _Requirements: 4.9, 4.10_

  - [ ] 13.4 Implement summary counter in `src/ui/ContadorResumen.tsx`
    - Per environment, count endpoints by `funcionando`, `fallando`, `parcial`, sin estado
    - Memoize with `useMemo`; update within 200 ms after any Estado change
    - Use `aria-live="polite"`
    - _Requirements: 4.8, 9.7_

  - [ ] 13.5 Implement "Completo" indicator per carpeta in `src/ui/CarpetaHeader.tsx`
    - Show `✓ Completo` only when every endpoint in the recursive group has Estado in both entornos
    - _Requirements: 4.11_

  - [ ]* 13.6 Write property test for search filter in `src/ui/busquedaFilter.property.test.ts`
    - **Property 13: Filtro de búsqueda case-insensitive**
    - **Validates: Requirements 4.9**
    - Generate `(arbColeccion, arbBusquedaQuery)`; assert visible set equals lowercase substring matches over `nombre`, `URL`, `método`

  - [ ]* 13.7 Write property test for summary counter in `src/ui/contadorResumen.property.test.ts`
    - **Property 14: Corrección del contador de resumen**
    - **Validates: Requirements 4.8**
    - Generate `(arbColeccion, arbEstadosMap)`; assert cardinality per `(estado, env)` matches definition

  - [ ]* 13.8 Write property test for "Completo" indicator in `src/ui/carpetaCompleto.property.test.ts`
    - **Property 15: Indicador "Completo" por carpeta**
    - **Validates: Requirements 4.11**
    - Generate `(arbCarpetaArbol, arbEstadosMap)`; assert biconditional with full coverage

- [ ] 14. Implement endpoint detail panel
  - [ ] 14.1 Render detail panel in `src/ui/Detalle.tsx`
    - Show nombre, método, masked URL, folderPath; Estado control + nota field per Entorno_Tracking
    - Nota max 500 characters with character counter
    - _Requirements: 5.7, 5.8, 5.9, 8.4, 8.5_

  - [ ] 14.2 Wire optimistic Estado/nota updates in `src/ui/Detalle.tsx`
    - Reuse `updateEstado` / `updateNota`; revert on failure
    - Reject nota with > 500 characters with explicit message; preserve previous nota
    - _Requirements: 5.4, 5.5, 5.7, 5.8, 5.9, 5.11_

  - [ ]* 14.3 Write unit tests for nota validation in `src/ui/Detalle.test.ts`
    - 500-character nota saves; 501-character nota rejected; previous nota intact
    - _Requirements: 5.9_

- [ ] 15. Implement diálogos and orphan section
  - [ ] 15.1 Implement confirmation dialogs in `src/ui/Dialogos.tsx`
    - Replace-Coleccion dialog: "Reemplazar" / "Cancelar"
    - Eliminar-huerfanos dialog: "Confirmar" / "Cancelar"; on success show count of removed states
    - Limpiar-todos dialog: "Esta accion eliminara todos los estados registrados y no se puede deshacer" + "Confirmar" / "Cancelar"
    - _Requirements: 2.10, 2.11, 3.10, 3.11, 6.7, 6.8, 6.9_

  - [ ] 15.2 Render "Endpoints retirados" section in `src/ui/EndpointsRetirados.tsx`
    - List orphan estados; show only when present; expose "Eliminar estados huerfanos" / "Conservar estados huerfanos" actions
    - Render within 2 seconds of reimport completion
    - _Requirements: 3.4, 3.5, 3.6, 3.12_

  - [ ] 15.3 Implement export-states control in `src/ui/ExportEstadosBoton.tsx`
    - Generate JSON via Reporter and trigger download
    - _Requirements: 6.3, 6.11_

  - [ ] 15.4 Implement export-report control with filters in `src/ui/ExportReporteDialogo.tsx`
    - UI to choose CSV vs JSON, select estados/entornos filters, complete and download within 10 s
    - On filter producing no rows: show informational message, still emit headers-only CSV / empty-array JSON
    - _Requirements: 7.1, 7.2, 7.3, 7.6, 7.7, 7.8_

- [ ] 16. Apply accessibility polish across UI
  - [ ] 16.1 Add ARIA attributes and keyboard navigation in `src/ui/a11y.ts`
    - Each interactive control: `role`, `aria-label` ≥ 3 characters, `aria-pressed` / `aria-expanded` / `aria-checked` as applicable
    - `/` focuses search; `Esc` closes dialogs; `Enter`/`Space` activates controls; collapsible carpeta headers as `<button>` with `aria-expanded`
    - _Requirements: 9.5, 9.6, 9.7_

  - [ ] 16.2 Add focus indicator styles in `src/ui/styles/focus.css`
    - `:focus-visible { outline: 2px solid <color> }` with ≥ 3:1 contrast against adjacent background
    - Visible on every interactive control
    - _Requirements: 9.8_

  - [ ]* 16.3 Write property test for accessible labeling in `src/ui/a11y.property.test.ts`
    - **Property 16: Etiquetado accesible mínimo**
    - **Validates: Requirements 9.5**
    - Render representative UI states; for every interactive element, assert resolved `accessibleName.trim().length ≥ 3`

  - [ ]* 16.4 Write axe-core audit suite in `src/ui/a11y.axe.test.ts`
    - Run axe over: empty welcome, with-collection tablero, with-search-results, dialogs open, quota banner active
    - _Requirements: 9.7_

- [ ] 17. Wire everything together and add end-to-end coverage
  - [ ] 17.1 Compose application entry point in `src/main.tsx`
    - Mount `<App />`; on boot call `LocalStore.loadEstados`; show banner if `!LocalStore.isAvailable()`
    - Hook collection-import flow → confirm replace dialog → `Importador_Coleccion` → `OrphanDetector` → merge → render
    - _Requirements: 1.4, 1.5, 1.6, 2.10, 3.4, 6.2, 6.10_

  - [ ]* 17.2 Write end-to-end Playwright tests in `tests/e2e/`
    - Flow: import collection → mark estados → export CSV report → reimport states JSON → assert tablero matches
    - Flow: reimport modified collection → orphans appear → confirm removal
    - Flow: cargar Coleccion mientras hay una cargada → diálogo Reemplazar/Cancelar
    - _Requirements: 1.4, 2.10, 3.4, 6.4, 6.11, 7.5_

  - [ ]* 17.3 Write smoke tests for browser compatibility in `tests/smoke/`
    - Run import/persist/export flow in Chromium, Firefox, WebKit (latest two stable lines)
    - Assert no outbound network requests during the flow
    - _Requirements: 1.3, 1.5, 1.6, 9.1_

- [ ] 18. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP, though property tests are strongly recommended given the design's extensive Correctness Properties.
- Each task references specific requirement clauses for traceability.
- Property tests are placed close to the code they validate so regressions surface early during incremental development.
- Checkpoints (tasks 7, 11, 18) ensure incremental validation between major phases.
- The Coleccion is intentionally not persisted to `localStorage` to comply with Requirement 8.7; only Estados, huerfanos, and `coleccionMeta` (no sensitive fields) are persisted.
- All code examples and implementations use TypeScript per the design's framework choice.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "3.2", "4.2", "8.1"] },
    { "id": 4, "tasks": ["4.3", "4.4", "5.1", "8.2", "8.3"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["5.3"] },
    { "id": 7, "tasks": ["5.4", "5.5", "5.6", "6.1", "9.1"] },
    { "id": 8, "tasks": ["6.2", "6.3", "9.2", "9.3"] },
    { "id": 9, "tasks": ["6.4", "10.1"] },
    { "id": 10, "tasks": ["10.2", "10.3"] },
    { "id": 11, "tasks": ["10.4", "10.5"] },
    { "id": 12, "tasks": ["12.1", "12.2"] },
    { "id": 13, "tasks": ["12.3"] },
    { "id": 14, "tasks": ["13.1", "13.2", "13.3", "13.4", "13.5"] },
    { "id": 15, "tasks": ["13.6", "13.7", "13.8", "14.1", "15.1", "15.2", "15.3", "15.4", "16.2"] },
    { "id": 16, "tasks": ["14.2", "16.1"] },
    { "id": 17, "tasks": ["14.3", "16.3", "16.4"] },
    { "id": 18, "tasks": ["17.1"] },
    { "id": 19, "tasks": ["17.2", "17.3"] }
  ]
}
```
