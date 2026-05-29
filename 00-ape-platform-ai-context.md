---
inclusion: always
---

# Contexto obligatorio (ape-platform raíz)

Antes de proponer cambios:

1. Leer `docs/ai/repository-map.md`.
2. Verificar si `ape-services`, `ape-react-apps`, `ape-data-insights`, `ape-designs` tienen contenido local.
3. Si no hay código de subrepos, trabajar con evidencia de `ape-platform` y documentar la limitación.

## Reglas clave

- No asumir migración 1:1 desde Oracle SPE.
- Separar hechos verificados vs hipótesis.
- Usar comandos reales desde `Makefile` raíz cuando aplique.
- Priorizar configuración efectiva (`.devcontainer/`, workspace, Makefile) sobre documentación potencialmente desactualizada.

## Fuentes de contexto recomendadas

- `CLAUDE.md`
- `CODEX.md`
- `docs/ai/architecture.md`
- `docs/ai/backend-patterns.md`
- `docs/ai/frontend-patterns.md`
- `docs/ai/database-oracle-spe.md`
- `docs/ai/current-modernization-goals.md`
- `docs/ai/common-commands.md`
- `docs/ai/troubleshooting.md`

