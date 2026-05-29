# Design Document

## Overview

El **API Status Tracker** es una Single Page Application (SPA) que se ejecuta enteramente en el navegador del QA, sin backend propio ni dependencias de servicios remotos. Toda la lógica de importación, parseo, persistencia, búsqueda y exportación corre en JavaScript del lado del cliente; los datos se guardan en `localStorage` y los archivos se generan/leen mediante las APIs `File`, `Blob` y `URL.createObjectURL`.

### Decisiones clave de diseño

| Decisión | Alternativas consideradas | Justificación |
|---|---|---|
| SPA estática (HTML + JS + CSS) sin backend | Backend Node con DB compartida | El requisito 1 prohíbe enviar datos a servidores y exige autonomía; QAs solo tienen acceso de invitado a la colección de Insomnia. |
| `localStorage` como Persistencia_Local | `IndexedDB`, `sessionStorage` | `localStorage` sobrevive recargas/reaperturas (req 1.4, 6.2), tiene API síncrona simple y es soportada universalmente. La cuota (~5–10 MB por origen) es suficiente para Estados y notas, ya que la Colección no se persiste en su totalidad. |
| TypeScript + framework liviano (Preact/React) con bundler (Vite) | Vanilla JS; Vue; Angular | TypeScript reduce errores en parsing y modelado de datos; un framework liviano facilita actualización del Tablero (<200 ms / <500 ms) sin recargar; Vite produce un bundle estático servible desde un sistema de archivos local o cualquier hosting estático. |
| Endpoint_ID = `_id` de Insomnia o hash determinista (SHA-256 truncado) de método + URL + ruta de carpetas | UUID aleatorio por importación | Estabilidad entre reimportaciones (req 3.1, 3.2): un hash determinista produce el mismo identificador para los mismos atributos. |
| CSV generado manualmente con escape RFC 4180 + JSON con `JSON.stringify` ordenado | Librerías externas (`papaparse`, etc.) | Mantiene el bundle pequeño, evita dependencias y permite control exacto sobre escapado de caracteres especiales y orden de campos para garantizar la propiedad de round-trip. |
| Hash en cliente: `crypto.subtle.digest("SHA-256", ...)` (Web Crypto API) | Implementación propia de hash | Web Crypto está disponible en Chrome/Firefox/Edge actuales (req 9.1) y es una primitiva auditada. |

### Restricciones operacionales

- Sin backend propio, sin telemetría, sin llamadas a Insomnia Cloud Sync (req 1.3).
- El bundle se sirve desde un origen estático (puede ser `file://` para uso totalmente local o un host estático).
- Datos sensibles nunca se persisten ni se incluyen en exportaciones (req 8).
- Compatibilidad: Chrome, Firefox y Edge en sus dos versiones estables más recientes (req 9.1).

---

## Architecture

### Diagrama de alto nivel

```mermaid
flowchart TB
    subgraph UI["Capa UI (componentes)"]
        Welcome[Pantalla de bienvenida]
        Tablero[Tablero de Endpoints]
        Detalle[Panel de detalle de Endpoint]
        Dialogos[Diálogos de confirmación]
        Banner[Banner de cuota agotada]
    end

    subgraph App["Capa de aplicación (lógica de dominio)"]
        ImportadorColeccion[Importador_Coleccion]
        ImportadorEstados[Importador_Estados]
        Scrubber[Scrubber de datos sensibles]
        Hasher[Generador Endpoint_ID]
        OrphanDetector[Detector de huérfanos]
        Reporter[Generador de Reportes CSV/JSON]
        Filtro[Filtro de búsqueda y reporte]
        ContadorResumen[Contador de resumen]
    end

    subgraph Persistencia["Capa de persistencia"]
        LocalStore[Adaptador localStorage]
    end

    subgraph BrowserAPIs["APIs del navegador"]
        FileAPI[File / FileReader]
        Blob[Blob / URL.createObjectURL]
        Crypto[crypto.subtle SHA-256]
        Storage[localStorage]
    end

    Welcome --> ImportadorColeccion
    Tablero --> Detalle
    Tablero --> Reporter
    Tablero --> Filtro
    Tablero --> ContadorResumen
    Detalle --> LocalStore
    Dialogos --> ImportadorColeccion
    Dialogos --> OrphanDetector

    ImportadorColeccion --> FileAPI
    ImportadorColeccion --> Scrubber
    ImportadorColeccion --> Hasher
    ImportadorColeccion --> OrphanDetector
    ImportadorEstados --> FileAPI
    ImportadorEstados --> LocalStore
    Reporter --> Blob
    Hasher --> Crypto
    LocalStore --> Storage
    Banner --> LocalStore
```

### Flujo de importación de Colección

```mermaid
sequenceDiagram
    participant QA
    participant UI as UI
    participant IC as Importador_Coleccion
    participant SC as Scrubber
    participant HG as Hasher
    participant OD as OrphanDetector
    participant LS as Persistencia_Local

    QA->>UI: Selecciona archivo .json
    UI->>IC: importar(archivo)
    IC->>IC: Valida tamaño <= 50 MB
    IC->>IC: Valida JSON sintáctico
    IC->>IC: Valida formato Insomnia v4
    IC->>SC: extraerCamposSeguros(resource)
    SC-->>IC: { name, method, url, folderPath, _id? }
    IC->>HG: ensureEndpointId(endpoint)
    HG-->>IC: Endpoint_ID
    IC->>LS: leerEstadosExistentes()
    LS-->>IC: estadosPrevios
    IC->>OD: detectarHuerfanos(prev, nuevos)
    OD-->>IC: { conservados, huerfanos }
    IC->>LS: persistirEstadosFusionados()
    IC-->>UI: { coleccion, advertencias, huerfanos }
    UI-->>QA: Renderiza Tablero + sección "Endpoints retirados"
```

### Capas y separación de responsabilidades

1. **UI (presentación)**: componentes que reciben estado por props y emiten eventos de usuario. No accede directamente a `localStorage` ni a `FileReader`. Cumple objetivos de feedback visual <100 ms (req 9.3) y completitud <500 ms (req 9.4).
2. **Aplicación (dominio)**: funciones puras y módulos sin estado para parsing, hashing, scrubbing, generación de reportes y detección de huérfanos. Estas funciones son el objetivo principal de las pruebas basadas en propiedades.
3. **Persistencia**: una capa adaptadora `LocalStore` que abstrae `localStorage`, captura excepciones de cuota (`QuotaExceededError`) y serializa/deserializa el modelo de Estados.
4. **Navegador**: APIs nativas (`File`, `Blob`, `crypto.subtle`, `localStorage`).

---

## Components and Interfaces

### Importador_Coleccion

**Responsabilidad**: leer un archivo, validarlo y producir una `ColeccionInterna` segura.

```ts
type ResultadoImportacionColeccion =
  | { ok: true; coleccion: ColeccionInterna; advertencias: AdvertenciaImport[] }
  | { ok: false; codigoError: CodigoErrorImport; mensaje: string };

interface ImportadorColeccion {
  importar(archivo: File): Promise<ResultadoImportacionColeccion>;
}

type CodigoErrorImport =
  | 'TAMANO_EXCEDIDO'         // > 50 MB (req 2.3)
  | 'JSON_INVALIDO'           // (req 2.4)
  | 'FORMATO_NO_INSOMNIA_V4'  // (req 2.5)
  | 'SIN_ENDPOINTS'           // (req 2.9)
  | 'LECTURA_LOCAL_FALLO'     // (req 1.7)
  | 'DATOS_SENSIBLES_NO_EXCLUIDOS'; // (req 8.3)
```

**Algoritmo**:

1. Verifica `archivo.size <= 50 * 1024 * 1024`. Si no, retorna `TAMANO_EXCEDIDO`.
2. Lee el archivo con `FileReader.readAsText` (UTF-8). Falla local → `LECTURA_LOCAL_FALLO`.
3. `JSON.parse`. Falla → `JSON_INVALIDO`.
4. Verifica `_type === 'export'` y `__export_format === 4` (formato Insomnia v4). Si no → `FORMATO_NO_INSOMNIA_V4`.
5. Recorre `resources[]` clasificando por `_type`:
   - `request` → candidato a Endpoint.
   - `request_group` → carpeta (referenciada por `parentId`).
   - `environment`, `cookie_jar`, `workspace`, `unit_test*`, etc. → ignorados.
6. Construye un mapa de carpetas `parentId → ruta` resolviendo recursivamente con detección de ciclos (límite duro 50 niveles para evitar bucles maliciosos).
7. Para cada `request`:
   - Llama al **Scrubber** para extraer únicamente `{ name, method, url, folderPath, _id? }`.
   - Si falta `method` o `url` → omite y suma a contador de advertencia (req 2.7).
   - Si el Scrubber no puede excluir un Dato_Sensible → cancela toda la importación con `DATOS_SENSIBLES_NO_EXCLUIDOS` (req 8.3).
   - Llama al **Hasher** para asignar `Endpoint_ID`.
8. Si el resultado tiene 0 endpoints → `SIN_ENDPOINTS`.
9. Devuelve la `ColeccionInterna` y las advertencias.

### Scrubber de datos sensibles

**Responsabilidad**: garantizar que la representación interna sólo contenga los 5 campos seguros.

```ts
interface CamposSeguros {
  name: string;
  method: HttpMethod;
  url: string;          // mantiene sintaxis textual original (req 8.4)
  folderPath: string[]; // ruta de carpetas, p.ej. ["API", "Auth"]
  _id?: string;         // tal como viene de Insomnia, si existe
}

interface Scrubber {
  extraerCamposSeguros(rawRequest: unknown): CamposSeguros | null;
  enmascararVariablesSensibles(url: string): string;
}
```

**Reglas**:

- `extraerCamposSeguros` construye un objeto literal nuevo con solo los 5 campos. No llama a `Object.assign` con la entrada cruda. Los campos `headers`, `body`, `authentication`, `parameters`, etc., se descartan en el origen y nunca llegan al modelo en memoria (req 8.1, 8.2).
- Si la entrada no es un objeto plano, o algún campo seguro es de tipo inesperado (p.ej. `method` no es `string`), retorna `null` y la importación lo descarta.
- Si por algún motivo el constructor lanza al copiar campos seguros (p.ej. `Proxy` malicioso), el Importador_Coleccion lo cataloga como `DATOS_SENSIBLES_NO_EXCLUIDOS` (req 8.3).
- `enmascararVariablesSensibles(url)` reemplaza referencias `{{ var }}` cuyo nombre, en minúsculas, contiene `token | password | secret | key | auth | credential | bearer`, por la cadena literal `{{oculto}}` (req 8.5). No evalúa la variable.

**Lista negra de tokens (case-insensitive, comparación por subcadena)**:

```
['token', 'password', 'secret', 'key', 'auth', 'credential', 'bearer']
```

### Hasher (generador de Endpoint_ID)

```ts
interface Hasher {
  ensureEndpointId(input: {
    _id?: string;
    method: HttpMethod;
    url: string;
    folderPath: string[];
  }): Promise<string>;
}
```

**Algoritmo**:

1. Si `_id` está definido y no es cadena vacía después de `trim`, retorna `_id` tal cual (req 3.1).
2. Si no, computa una representación canónica: `method.toUpperCase() + '\n' + url + '\n' + folderPath.join('/')`.
3. Calcula SHA-256 con `crypto.subtle.digest`. Toma los primeros 16 bytes y los codifica en hex (32 caracteres). Prefija con `gen_` para distinguirlos de IDs nativos.
4. Retorna `gen_<hex32>`.

**Propiedad clave (req 3.2)**: la función es determinista; las mismas entradas producen siempre el mismo `Endpoint_ID`.

### Detector de huérfanos

```ts
interface OrphanDetector {
  detectarHuerfanos(
    estadosPrevios: EstadosMap,
    nuevaColeccion: ColeccionInterna
  ): {
    conservados: EstadosMap;
    huerfanos: EstadosMap;
  };
}
```

**Algoritmo**: para cada `endpointId` en `estadosPrevios`, lo clasifica como `conservado` si aparece en `nuevaColeccion.endpointIds`, o `huerfano` en caso contrario (req 3.3, 3.4). El paso entero se completa síncronamente después del parseo y se garantiza una latencia total < 2 s desde fin de la reimportación (req 3.4).

### Importador_Estados

```ts
interface ImportadorEstados {
  importar(archivo: File): Promise<ResultadoImportacionEstados>;
}

type ResultadoImportacionEstados =
  | { ok: true; estados: EstadosMap }
  | { ok: false; codigoError: 'JSON_INVALIDO' | 'FORMATO_INESPERADO' | 'LECTURA_LOCAL_FALLO'; mensaje: string };
```

**Algoritmo**:

1. Lee el archivo como texto UTF-8.
2. `JSON.parse`. Falla → `JSON_INVALIDO` (req 6.5).
3. Valida que sea un array de entradas y que cada entrada tenga `endpointId`, `environment` ∈ `{produccion, local}` y `status` ∈ `{funcionando, fallando, parcial}`. Si alguna entrada falla → `FORMATO_INESPERADO` (req 6.6).
4. Construye `EstadosMap` y lo retorna. La fusión con la colección se hace en una capa superior (que llama a `LocalStore.replaceEstados`).

### Tablero

**Responsabilidad**: renderizar la lista de Endpoints, agrupados por carpeta, con sus Estados, contadores y filtro de búsqueda.

```ts
interface TableroProps {
  coleccion: ColeccionInterna;
  estados: EstadosMap;
  huerfanos: EstadosMap;
  busqueda: string;
  onCambiarEstado(endpointId: string, env: Entorno_Tracking, estado: Estado): void;
  onAbrirDetalle(endpointId: string): void;
  onAccionHuerfanos(accion: 'eliminar' | 'conservar'): void;
}
```

**Comportamiento**:

- Renderiza columnas: nombre, método, URL (URL pasa por `Scrubber.enmascararVariablesSensibles`), Estado producción, Estado local (req 4.1).
- Agrupa por carpeta colapsable, expandida por defecto al cargar (req 4.2).
- Mapeo de iconos: `funcionando → ✅`, `fallando → ❌`, `parcial → ⚠️`, sin estado → `—` (req 4.3–4.6).
- Indicador de completitud por carpeta `✓ Completo` cuando todos los endpoints del grupo tienen Estado en ambos entornos (req 4.11).
- Filtro de búsqueda case-insensitive sobre `nombre`, `URL`, `método`, máximo 200 caracteres, debounce 200 ms para cumplir el presupuesto de 300 ms (req 4.9).
- Contador de resumen por entorno: `funcionando | fallando | parcial | sin estado`, recalculado en `< 200 ms` después de cualquier cambio de Estado (req 4.8). Implementación: memoización con `useMemo` o equivalente, evitando recorrer toda la colección dos veces.

### Panel de detalle de Endpoint

- Muestra nombre, método, URL enmascarada, ruta de carpeta y, para cada Entorno_Tracking, el control de cambio de Estado y el campo de nota (max 500 caracteres, req 5.7–5.9).
- El control de Estado emite eventos optimistas: actualiza inmediatamente el indicador visual (< 100 ms, req 5.4) y luego dispara el guardado. Si el guardado falla → revierte (req 5.11).
- Timestamp de cambio se registra como `new Date().toISOString()` UTC (req 5.10).

### Generador de Reportes

```ts
interface Reporter {
  exportarCSV(filtro: FiltroReporte, datos: DatosReporte): Promise<Blob>;
  exportarJSON(filtro: FiltroReporte, datos: DatosReporte): Promise<Blob>;
}

interface FiltroReporte {
  estados?: Set<Estado>;
  entornos?: Set<Entorno_Tracking>;
}
```

**CSV**:

- UTF-8 con BOM opcional para abrir en Excel.
- Cabeceras fijas en orden estable: `nombre, metodo, url, estado_produccion, estado_local, nota, ultimo_cambio_iso`.
- Escape RFC 4180: campos con `,`, `"` o saltos de línea van entre comillas dobles, y `"` se escapa como `""`.
- Si el filtro no produce filas → solo cabeceras (req 7.7).

**JSON**:

- Estructura: `{ "exportadoEn": "<ISO>", "endpoints": [ { "endpointId", "nombre", "metodo", "url", "estado_produccion", "estado_local", "nota_produccion", "nota_local", "ultimo_cambio_produccion", "ultimo_cambio_local" }, ... ] }`.
- Incluye `endpointId` para round-trip (req 7.4, 7.5).
- Si el filtro no produce entradas → `endpoints: []` (req 7.7).

**Descarga**: genera `Blob`, crea `URL.createObjectURL`, dispara click sintético en `<a download>`. Revoca el `URL` con `URL.revokeObjectURL` en `finally`. Tiempo total < 10 s (req 7.6).

**Manejo de fallo**: si la generación lanza, captura, no genera link de descarga, no modifica el modelo en memoria, y muestra mensaje (req 7.8).

### Persistencia_Local (adaptador localStorage)

```ts
interface LocalStore {
  loadEstados(): EstadosMap;
  saveEstados(estados: EstadosMap): void; // < 300 ms (req 6.1)
  replaceEstados(estados: EstadosMap): void;
  clearEstados(): void;
  isAvailable(): boolean;
}
```

**Esquema en localStorage**:

| Clave | Valor |
|---|---|
| `apiTracker:version` | `"1"` (entero como string para migraciones futuras) |
| `apiTracker:estados` | JSON de `EstadosMap` |
| `apiTracker:huerfanos` | JSON de `EstadosMap` retirados |
| `apiTracker:coleccionMeta` | JSON con `{ importadaEn, totalEndpoints, hashColeccion }` (no almacena la colección completa) |

> **Nota**: la Colección NO se persiste para evitar acumular datos sensibles latentes. En cada apertura el QA carga la Colección desde el archivo, pero los Estados se conservan asociados a `Endpoint_ID` (req 1.4 + req 8.7).

**Manejo de cuota**:

- `saveEstados` envuelve `setItem` en `try/catch` y captura `QuotaExceededError` (DOMException code 22 / nombre `QuotaExceededError` o `NS_ERROR_DOM_QUOTA_REACHED` en Firefox).
- En caso de cuota agotada o `localStorage` indisponible (modo privado, política): emite evento `cuotaAgotada` que el banner fijo no descartable consume (req 6.10), sugiriendo "Exportar estados" para no perder trabajo.

### Banner y diálogos

- **Banner cuota**: fijo en la parte superior, no descartable, con texto descriptivo y botón "Exportar estados ahora".
- **Diálogo de reemplazo de Colección**: botones "Reemplazar" / "Cancelar" (req 2.10).
- **Diálogo de eliminar huérfanos**: "Confirmar" / "Cancelar" (req 3.10).
- **Diálogo de limpiar todos los estados**: texto fijo y botones "Confirmar" / "Cancelar" (req 6.7).

---

## Data Models

### Tipos primitivos

```ts
type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD';
type Estado = 'funcionando' | 'fallando' | 'parcial';
type Entorno_Tracking = 'produccion' | 'local';
```

### Endpoint

```ts
interface Endpoint {
  endpointId: string;        // 'gen_<hex32>' o el _id de Insomnia
  nombre: string;            // del campo `name` del request
  metodo: HttpMethod;
  url: string;               // texto crudo de Insomnia, con variables {{...}}
  folderPath: string[];      // ruta jerárquica, p.ej. ["API", "Auth"]
}
```

### ColeccionInterna

```ts
interface ColeccionInterna {
  importadaEn: string;       // ISO 8601 UTC
  endpoints: Endpoint[];     // orden estable de aparición
  carpetas: CarpetaArbol;    // árbol para renderizado agrupado
}

interface CarpetaArbol {
  nombre: string;            // '' para raíz
  endpoints: Endpoint[];
  hijos: CarpetaArbol[];
}
```

### Estado por Endpoint y Entorno

```ts
interface EstadoEntrada {
  endpointId: string;
  environment: Entorno_Tracking;
  status: Estado;
  nota: string;              // '' si no hay nota; max 500 caracteres
  timestamp: string;         // ISO 8601 UTC del último cambio
}

// EstadosMap: clave compuesta endpointId + environment
type EstadosMap = Record<string, EstadoEntrada>;
// donde clave = `${endpointId}::${environment}`
```

### Formato de archivo exportado de Estados (req 6.3, 6.11)

```json
{
  "version": 1,
  "exportadoEn": "2025-01-15T12:34:56.789Z",
  "estados": [
    {
      "endpointId": "gen_a1b2c3...",
      "environment": "produccion",
      "status": "funcionando",
      "nota": "OK desde el 14/01",
      "timestamp": "2025-01-14T09:00:00.000Z"
    }
  ]
}
```

### Formato de Reporte JSON (req 7.2, 7.4)

```json
{
  "version": 1,
  "exportadoEn": "2025-01-15T12:34:56.789Z",
  "filtros": { "estados": ["fallando"], "entornos": ["produccion"] },
  "endpoints": [
    {
      "endpointId": "gen_a1b2c3...",
      "nombre": "Login",
      "metodo": "POST",
      "url": "https://api.example.com/login",
      "estado_produccion": "fallando",
      "estado_local": "funcionando",
      "nota_produccion": "500 intermitente",
      "nota_local": "",
      "ultimo_cambio_produccion": "2025-01-14T09:00:00.000Z",
      "ultimo_cambio_local": "2025-01-12T11:00:00.000Z"
    }
  ]
}
```

### Formato de Reporte CSV (req 7.1)

```
nombre,metodo,url,estado_produccion,estado_local,nota,ultimo_cambio_iso
Login,POST,https://api.example.com/login,fallando,funcionando,"500 intermitente",2025-01-14T09:00:00.000Z
```

### Formato Insomnia Export v4 (subset relevante para parsing)

```jsonc
{
  "_type": "export",
  "__export_format": 4,
  "__export_date": "2024-...",
  "__export_source": "insomnia.desktop.app:v...",
  "resources": [
    {
      "_id": "req_abc123",
      "_type": "request",
      "parentId": "fld_xyz789",
      "name": "Login",
      "method": "POST",
      "url": "{{base_url}}/login",
      // campos ignorados por el Scrubber:
      "headers": [...],
      "body": {...},
      "authentication": {...},
      "parameters": [...]
    },
    {
      "_id": "fld_xyz789",
      "_type": "request_group",
      "parentId": "wrk_root",
      "name": "Auth"
    }
  ]
}
```

**Estrategia de parseo**:

1. Indexar `resources` por `_id` para construir el grafo de carpetas.
2. Para cada `request`, resolver `folderPath` recorriendo `parentId` hasta la raíz, deteniéndose si encuentra ciclo (caso defensivo) o supera profundidad 50.
3. Para cada `request`, llamar al Scrubber para producir un `CamposSeguros` (los demás campos del recurso jamás se copian al modelo interno).
4. Llamar al Hasher para producir el `Endpoint_ID`.



---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Aplicabilidad de PBT

El núcleo de dominio de esta aplicación (parsing de Insomnia v4, hashing determinista de Endpoint_ID, fusión con detección de huérfanos, scrubbing de datos sensibles, filtrado de búsqueda y reporte, serialización CSV/JSON, round-trip de Estados) está formado por funciones puras con espacios de entrada amplios y propiedades universales. PBT es la herramienta adecuada para estas capas.

Los aspectos de UI (renderizado, latencia, foco, contraste), de empaquetado (compatibilidad de navegadores) y de configuración (banner de cuota) se cubren con tests de ejemplo, smoke tests, benchmarks o auditorías de accesibilidad, según corresponde.

### Property 1: Round-trip de Estados a través de Persistencia_Local

*For any* `EstadosMap` válido, persistirlo con `LocalStore.saveEstados` y leerlo de vuelta con `LocalStore.loadEstados` (sin alterar el almacenamiento intermedio) produce un `EstadosMap` igual campo a campo en `endpointId`, `environment`, `status`, `nota` y `timestamp` para cada entrada.

**Validates: Requirements 1.4, 6.2**

### Property 2: Fidelidad del Importador_Coleccion

*For any* archivo Insomnia Export v4 sintéticamente generado con N requests bien formados (con `method` y `url` no vacíos), la `ColeccionInterna` resultante tiene exactamente N Endpoints y, para cada request del archivo, existe un Endpoint en el resultado tal que `nombre`, `metodo`, `url` y `folderPath` coinciden con los del archivo fuente.

**Validates: Requirements 2.1, 2.6, 2.8, 2.12**

### Property 3: Validación de archivos Insomnia v4

*For any* cadena `s`, si `JSON.parse(s)` lanza, el Importador_Coleccion la rechaza con código `JSON_INVALIDO`; si `JSON.parse(s)` produce un objeto cuya `_type !== 'export'` o `__export_format !== 4`, el Importador_Coleccion la rechaza con código `FORMATO_NO_INSOMNIA_V4`.

**Validates: Requirements 2.4, 2.5**

### Property 4: Determinismo del Endpoint_ID

*For any* tupla `(method, url, folderPath)` y para cualquier `_id` ausente o vacío, dos invocaciones a `ensureEndpointId` producen el mismo `Endpoint_ID`. Adicionalmente, *for any* request con `_id` no vacío tras `trim`, `ensureEndpointId` retorna ese `_id` literal.

**Validates: Requirements 3.1, 3.2**

### Property 5: Preservación atómica de Estados sobrevivientes a reimportación

*For any* par `(estadosPrevios, nuevaColeccion)`, todo `endpointId` presente en ambos (en `estadosPrevios` y en `nuevaColeccion.endpoints`) tiene en el `EstadosMap` resultante una entrada cuyas `status`, `nota` y `timestamp` son idénticas a las de `estadosPrevios`, sin importar que el `metodo`, `url` o `folderPath` del Endpoint hayan cambiado.

**Validates: Requirements 3.3, 3.7, 3.8**

### Property 6: Partición correcta de huérfanos

*For any* par `(estadosPrevios, nuevaColeccion)`, el conjunto `huerfanos` retornado por `OrphanDetector.detectarHuerfanos` es exactamente `{ k ∈ estadosPrevios : k.endpointId ∉ nuevaColeccion.endpoints.map(e => e.endpointId) }`, y el conjunto `conservados` es exactamente el complemento. Adicionalmente, eliminar huérfanos es idempotente: aplicar la eliminación dos veces produce el mismo `EstadosMap` que aplicarla una vez.

**Validates: Requirements 3.4, 3.5, 3.6, 3.12**

### Property 7: Localidad de cambios de Estado y nota

*For any* `EstadosMap` inicial `M`, *for any* `(endpointId, environment)` y nuevos valores `(status', nota')`, el `EstadosMap` resultante `M'` cumple: `M'[endpointId, environment]` tiene los nuevos valores con `timestamp` actualizado en formato ISO 8601 UTC, y para toda otra clave `k ≠ (endpointId, environment)`, `M'[k] === M[k]` campo a campo.

**Validates: Requirements 5.1, 5.2, 5.7, 5.8, 5.10**

### Property 8: Atomicidad ante fallos

*For any* operación de fusión, guardado o exportación que falle en cualquier punto intermedio, el estado observable del sistema (`EstadosMap`, `ColeccionInterna` y archivos generados) tras el fallo es idéntico al estado previo a iniciar la operación.

**Validates: Requirements 3.9, 5.11, 7.8**

### Property 9: Aislamiento de datos sensibles

*For any* archivo Insomnia v4 cuyos campos `headers`, `body`, `authentication`, `parameters` o `environment` contienen cadenas marcadoras únicas, ninguna cadena marcadora aparece en (a) la `ColeccionInterna` en memoria, (b) cualquier valor escrito en `localStorage`, (c) el archivo de Estados exportado, (d) el reporte CSV exportado, ni (e) el reporte JSON exportado.

**Validates: Requirements 8.1, 8.2, 8.6, 8.7**

### Property 10: Enmascarado de variables sensibles en URL

*For any* URL con cero o más referencias `{{nombreVar}}`, la cadena devuelta por `Scrubber.enmascararVariablesSensibles` es la URL original con cada `{{nombreVar}}` cuyo `nombreVar.toLowerCase()` contiene como subcadena alguno de `token | password | secret | key | auth | credential | bearer` reemplazada por `{{oculto}}`, y las demás variables preservadas literalmente. Ninguna variable se evalúa.

**Validates: Requirements 8.4, 8.5**

### Property 11: Round-trip de Estados vía exportación/importación

*For any* `EstadosMap` válido `M`, exportarlo con el control "Exportar estados" produce una cadena JSON `s` tal que `Importador_Estados.importar(File(s))` produce un `EstadosMap M'` igual a `M` campo a campo en `endpointId`, `environment`, `status`, `nota` y `timestamp` para cada entrada. Análogamente, exportar un Reporte JSON e importarlo con `Importador_Estados` produce un `EstadosMap` cuyas entradas coinciden con las del reporte en los campos comunes.

**Validates: Requirements 6.3, 6.4, 6.11, 7.4, 7.5**

### Property 12: Fidelidad y filtrado del Reporte

*For any* `(ColeccionInterna, EstadosMap, FiltroReporte)`, el reporte exportado (CSV o JSON) contiene una entrada por cada Endpoint de la Colección que satisface el filtro y ninguna otra; cada entrada contiene los campos requeridos (`nombre`, `metodo`, `url`, `estado_produccion`, `estado_local`, `nota`, `ultimo_cambio_iso`); si ningún Endpoint satisface el filtro, el CSV contiene únicamente la fila de cabeceras y el JSON contiene `endpoints: []`.

**Validates: Requirements 7.1, 7.2, 7.3, 7.7**

### Property 13: Filtro de búsqueda case-insensitive

*For any* `ColeccionInterna` y *for any* cadena de búsqueda `q` con `0 ≤ q.length ≤ 200`, el conjunto de Endpoints visibles en el Tablero después del filtro es exactamente `{ e ∈ Coleccion.endpoints : q.toLowerCase() ⊆ e.nombre.toLowerCase() ∨ q.toLowerCase() ⊆ e.url.toLowerCase() ∨ q.toLowerCase() ⊆ e.metodo.toLowerCase() }`.

**Validates: Requirements 4.9**

### Property 14: Corrección del contador de resumen

*For any* `(ColeccionInterna, EstadosMap)`, el contador de resumen para cada `(estado ∈ {funcionando, fallando, parcial, sin estado}, environment ∈ {produccion, local})` es exactamente la cardinalidad de `{ e ∈ Coleccion.endpoints : EstadosMap[(e.endpointId, environment)].status = estado }` (con "sin estado" representando ausencia de entrada).

**Validates: Requirements 4.8**

> Nota: la propiedad cubre la corrección lógica del contador. La latencia (≤ 200 ms) se valida por benchmark, no por la propiedad.

### Property 15: Indicador "Completo" por carpeta

*For any* `(CarpetaArbol C, EstadosMap)`, el indicador "Completo" se muestra en la cabecera de `C` si y solo si para todo `e ∈ endpointsRecursivos(C)` y todo `env ∈ {produccion, local}`, `EstadosMap[(e.endpointId, env)]` está definido.

**Validates: Requirements 4.11**

### Property 16: Etiquetado accesible mínimo

*For any* estado de UI generado por la aplicación, todo elemento del DOM que sea control interactivo (botón, enlace, input, select, control con `role` interactivo) tiene un nombre accesible (`accessibleName` resuelto vía `aria-label`, `aria-labelledby`, `<label>` o contenido textual) cuya longitud después de `trim` es `≥ 3` caracteres.

**Validates: Requirements 9.5**

---

## Error Handling

### Estrategia general

- **Errores de validación de entrada** se reportan con códigos discretos y mensajes textuales en español tal como exigen los requisitos. La UI traduce el código a un mensaje visible y accionable.
- **Errores de plataforma** (`QuotaExceededError`, `localStorage` no disponible) se reportan vía banner fijo no descartable (req 6.10).
- **Errores no esperados** (excepciones genéricas) son capturados en el límite de cada operación (boundary), nunca propagan al usuario sin un mensaje específico.

### Tabla de errores

| Origen | Condición | Código / Mensaje | Recuperación |
|---|---|---|---|
| Importador_Coleccion | Tamaño > 50 MB | `TAMANO_EXCEDIDO` / "El archivo supera el tamaño maximo permitido de 50 MB" | Conserva tablero |
| Importador_Coleccion | JSON sintácticamente inválido | `JSON_INVALIDO` / "El archivo no es un JSON valido" | Conserva tablero |
| Importador_Coleccion | No es Insomnia v4 | `FORMATO_NO_INSOMNIA_V4` / "El archivo no corresponde al formato de Insomnia v4" | Conserva tablero |
| Importador_Coleccion | 0 endpoints extraíbles | `SIN_ENDPOINTS` / "No se encontraron endpoints en el archivo" | Conserva tablero |
| Importador_Coleccion | Fallo lectura local | `LECTURA_LOCAL_FALLO` / mensaje de lectura local fallida | Conserva tablero |
| Importador_Coleccion | Datos sensibles no excluibles | `DATOS_SENSIBLES_NO_EXCLUIDOS` / "Importacion cancelada por datos sensibles" | Cancela importación, descarta parcial |
| Importador_Coleccion | Endpoints individuales sin método/URL | Advertencia visible con conteo | Continúa, omite los inválidos |
| Importador_Estados | JSON inválido | `JSON_INVALIDO` / "El archivo de estados no es un JSON valido" | Conserva Estados |
| Importador_Estados | Estructura inválida | `FORMATO_INESPERADO` / "El archivo de estados no tiene el formato esperado" | Conserva Estados |
| Persistencia_Local | `QuotaExceededError` o no disponible | Banner fijo no descartable + sugerencia de exportar | Operación en RAM continúa; Estados no persisten hasta liberar cuota |
| Estado / nota | Nota > 500 caracteres | "La nota supera el limite de 500 caracteres" | Conserva nota previa |
| Cambio de Estado | Guardado falla | "El cambio de estado no pudo guardarse" | Revierte indicador visual, status y timestamp |
| Cambio de Estado | Excede 500 ms | "Cambio de estado cancelado por exceder el tiempo permitido" | Revierte |
| Reporte | Fallo durante generación o descarga | "La exportacion del reporte fallo" | Elimina parcial; conserva Estados/Coleccion |

### Reglas de atomicidad

- La fusión de Estados durante reimportación (req 3.8, 3.9) se aplica sobre una copia profunda. Si cualquier paso lanza, se descarta la copia y el `EstadosMap` original permanece intacto antes de escribir a `localStorage`.
- El guardado en `localStorage` se hace en una sola llamada `setItem` con el JSON completo: o todo se escribe, o el almacenamiento previo permanece sin cambios.
- La generación de Reporte se construye íntegra en memoria antes de invocar la descarga; un fallo no deja archivos parciales en el sistema (el `Blob` se descarta y `URL.revokeObjectURL` se llama).

---

## Testing Strategy

### Niveles de prueba

1. **Pruebas unitarias (example-based)** sobre componentes UI, mapeos visuales (icono ↔ estado), diálogos y casos específicos enumerados como `EXAMPLE` en el prework.
2. **Pruebas basadas en propiedades (property-based)** sobre el dominio puro: parser de Insomnia v4, hashing, fusión, scrubber, filtro de búsqueda, generador de reportes y round-trips. Implementadas con la biblioteca **fast-check** (TypeScript). No se implementa PBT desde cero.
3. **Pruebas de integración** end-to-end (Playwright) que ejercen un flujo completo: importar Colección → marcar Estados → exportar reporte → reimportar Estados, verificando comportamiento agregado.
4. **Smoke tests** en Chrome, Firefox y Edge (versión última y penúltima) verificando que el bundle carga, la UI inicial responde y no hay tráfico de red hacia hosts externos.
5. **Benchmarks de rendimiento** validando los presupuestos de latencia (200 ms para contador, 300 ms para búsqueda y persistencia, 500 ms para actualización tras cambio, 10 s para reporte). Ejecutados con datasets representativos (1000 endpoints).
6. **Auditoría de accesibilidad automatizada** con axe-core sobre los principales estados de UI (vacío, con colección, con resultados de búsqueda, con diálogos abiertos, con banner de cuota). Validación manual con lector de pantalla y navegación por teclado en cada release.

### Configuración de pruebas basadas en propiedades

- Biblioteca: **fast-check** (TypeScript).
- Cada propiedad se implementa con un único test de propiedad.
- Cada test corre **mínimo 100 iteraciones** (`numRuns: 100`).
- Cada test va etiquetado con un comentario referenciando la propiedad de diseño:

  ```ts
  // Feature: api-status-tracker, Property 1: Round-trip de Estados a través de Persistencia_Local
  ```

- Generadores principales:
  - `arbInsomniaV4Export`: genera exports v4 sintéticos con árboles de carpetas aleatorios y mezcla de requests con/sin `_id`, con/sin método, con/sin URL, y con campos sensibles aleatorios marcados con cadenas únicas.
  - `arbEndpointId`, `arbEstado`, `arbEntorno`, `arbNota` (cadena de 0–500 caracteres incluyendo Unicode), `arbTimestamp`.
  - `arbEstadosMap`: combina los anteriores en mapas consistentes.
  - `arbFiltroReporte`: combinaciones de subconjuntos de Estado y Entorno_Tracking.
  - `arbVarSensible` y `arbVarBenigna`: nombres de variables que disparan o no el enmascarado.
  - `arbBusquedaQuery`: cadena de 0 a 200 caracteres.

### Cobertura por propiedad

| # | Propiedad | Generadores | Aserciones |
|---|---|---|---|
| 1 | Round-trip Estados localStorage | `arbEstadosMap` | Igualdad campo a campo tras save → load |
| 2 | Fidelidad del Importador_Coleccion | `arbInsomniaV4Export` | Conteo y campos coinciden |
| 3 | Validación Insomnia v4 | `fc.string()`, `fc.anything()` | Códigos de error correctos |
| 4 | Determinismo Endpoint_ID | tuplas `(method, url, folderPath)` | Determinismo + uso de `_id` cuando existe |
| 5 | Preservación atómica | `(arbEstadosMap, arbColeccion)` | Identidad campo a campo de claves comunes |
| 6 | Partición huérfanos + idempotencia | `(arbEstadosMap, arbColeccion)` | Igualdad de conjuntos + idempotencia |
| 7 | Localidad de cambios | `arbEstadosMap`, `arb(endpointId, env)` | Cambio en una clave, intacto el resto |
| 8 | Atomicidad ante fallos | inyección de fallos | Estado final = estado inicial |
| 9 | Aislamiento de datos sensibles | `arbInsomniaV4Export` con marcadores | Marcadores ausentes en todos los sumideros |
| 10 | Enmascarado de variables | URLs con `arbVarSensible`/`arbVarBenigna` | Reemplazo selectivo correcto |
| 11 | Round-trip exportación/importación de Estados | `arbEstadosMap` | Igualdad campo a campo tras export → import |
| 12 | Fidelidad y filtrado del Reporte | `(arbColeccion, arbEstadosMap, arbFiltroReporte)` | Fidelidad + caso vacío |
| 13 | Filtro de búsqueda | `(arbColeccion, arbBusquedaQuery)` | Conjunto resultante = subconjunto especificado |
| 14 | Corrección del contador | `(arbColeccion, arbEstadosMap)` | Cardinalidad por `(estado, env)` |
| 15 | Indicador "Completo" | `(arbCarpetaArbol, arbEstadosMap)` | Bicondicional |
| 16 | Etiquetado accesible | estados UI generados | `accessibleName.length ≥ 3` |

### Equilibrio entre tests unitarios y de propiedades

- Los tests unitarios cubren mapeos visuales, diálogos, mensajes de error específicos y latencias (cuando se mide por benchmark). Se mantiene un volumen pequeño y enfocado para no duplicar lo que las propiedades ya garantizan.
- Las propiedades cubren la corrección lógica universal de las funciones puras del dominio.
- Los benchmarks complementan las propiedades validando que la corrección se logra dentro de los presupuestos de tiempo.

---

## Accessibility, Performance and Browser Compatibility

### Accesibilidad

- **WAI-ARIA 1.2** (req 9.7): cada control interactivo expone `role`, `aria-label` o `aria-labelledby`, `aria-pressed`/`aria-expanded`/`aria-checked` cuando aplique, y `aria-live="polite"` en el contador de resumen y en mensajes de estado para que lectores de pantalla anuncien cambios.
- **Navegación por teclado** (req 9.6): orden de tabulación natural por DOM; atajo `/` para enfocar la búsqueda; `Esc` cierra diálogos; `Enter`/`Space` activan controles; las cabeceras de carpetas colapsables son `<button>` con `aria-expanded`.
- **Indicador de foco** (req 9.8): outline `2px solid` con color cuyo contraste contra el fondo adyacente es ≥ 3:1. Se aplica vía CSS `:focus-visible` para evitar que el outline aparezca en clicks de ratón.
- **Etiquetas visibles ≥ 3 caracteres** (req 9.5): cada botón lleva texto visible (no solo iconos). Iconos de Estado del Tablero se acompañan de texto alternativo accesible (`aria-label="Estado funcionando"`).
- **Contraste de color general**: cumplir WCAG 2.1 AA (4.5:1 para texto normal, 3:1 para texto grande y componentes UI).

### Rendimiento (presupuestos)

| Operación | Presupuesto | Estrategia |
|---|---|---|
| Confirmación visual al inicio de una acción | 100 ms (req 9.3, 5.4) | Render optimista en el mismo tick síncrono |
| Actualización del contador tras cambio de Estado | 200 ms (req 4.8) | Memoización; recálculo incremental |
| Filtro de búsqueda en Tablero | 300 ms (req 4.9) | Debounce 200 ms + filtrado lineal sobre array en memoria |
| Persistencia de Estados | 300 ms (req 6.1) | Una sola llamada a `setItem` con JSON serializado |
| Actualización completa tras cambio de Estado | 500 ms (req 5.5, 9.4) | Render optimista + persistencia asíncrona |
| Detección de huérfanos tras reimportación | 2 s (req 3.4) | Comparación de conjuntos en memoria (Set lookup O(1)) |
| Generación y descarga de Reporte | 10 s (req 7.6) | Construcción incremental con array de strings, single concat para CSV |

Sobre datasets de 1000 endpoints (escenario realista) los benchmarks se ejecutan en CI para detectar regresiones.

### Compatibilidad de navegadores (req 9.1)

- **Soporte garantizado**: dos versiones estables más recientes de Chrome, Firefox y Edge (a la fecha de release de cada versión de la app).
- **APIs requeridas**: `localStorage`, `FileReader`, `Blob`, `URL.createObjectURL`, `crypto.subtle.digest`, `Object.fromEntries`, `Promise`, `Array.prototype.flat`. Todas disponibles en las versiones soportadas.
- **No se requieren polyfills** ni plugins (req 9.1, 9.2).
- **Bundle**: ES2022 transpilado a ES2020 conservativamente; sin dependencias nativas; servible desde `file://` o cualquier hosting estático.
- **Smoke tests** en una matriz CI (Chrome, Firefox, Edge × última, penúltima) verifican carga del bundle, importación, persistencia y exportación.

### Modo offline

La aplicación funciona sin conexión una vez cargado el bundle. Service Worker opcional para instalación PWA; no es requisito explícito pero es compatible con la arquitectura.
