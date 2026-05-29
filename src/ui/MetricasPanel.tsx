import type { ComponentChildren } from 'preact';
import type { Entorno_Tracking } from '../domain/types';

export interface ResumenContado {
  funcionando: number;
  parcial: number;
  fallando: number;
  sin: number;
}

export interface MetricasPanelProps {
  totalEndpoints: number;
  staging: ResumenContado;
  local: ResumenContado;
}

/**
 * Panel de métricas grandes para una carpeta. Muestra una rosquilla
 * (donut) por entorno con la composición de estados y los números
 * centrales: porcentaje "ejecutado" (funcionando) y total de endpoints.
 *
 * El SVG se construye a mano para no agregar una dependencia más; con
 * cuatro segmentos por gráfico el cálculo es trivial.
 */
export function MetricasPanel(props: MetricasPanelProps) {
  if (props.totalEndpoints === 0) return null;

  return (
    <div class="metricas-panel" role="region" aria-label="Resumen de la carpeta">
      <Card env="staging" total={props.totalEndpoints} resumen={props.staging} />
      <Card env="local" total={props.totalEndpoints} resumen={props.local} />
    </div>
  );
}

interface CardProps {
  env: Entorno_Tracking;
  total: number;
  resumen: ResumenContado;
}

function Card(props: CardProps) {
  const { funcionando, parcial, fallando, sin } = props.resumen;
  const pctFunc = props.total > 0 ? Math.round((funcionando / props.total) * 100) : 0;

  return (
    <div class={`metricas-card env-${props.env}`}>
      <div class="metricas-card-titulo">
        {props.env === 'staging' ? 'Staging' : 'Local'}
      </div>
      <div class="metricas-card-grafica">
        <Donut
          segments={[
            { value: funcionando, color: 'var(--ok-bg)' },
            { value: parcial, color: 'var(--partial-bg)' },
            { value: fallando, color: 'var(--fail-bg)' },
            { value: sin, color: 'var(--neutral)' },
          ]}
          size={140}
          stroke={18}
        >
          <text
            x="50%"
            y="50%"
            text-anchor="middle"
            dominant-baseline="central"
            class="metricas-pct"
          >
            {pctFunc}%
          </text>
          <text
            x="50%"
            y="68%"
            text-anchor="middle"
            dominant-baseline="central"
            class="metricas-pct-label"
          >
            OK
          </text>
        </Donut>
      </div>
      <ul class="metricas-leyenda">
        <Item color="ok" icon="✅" label="Funcionando" valor={funcionando} total={props.total} />
        <Item color="partial" icon="⚠️" label="Parcial" valor={parcial} total={props.total} />
        <Item color="fail" icon="❌" label="Fallando" valor={fallando} total={props.total} />
        <Item color="neutral" icon="—" label="Sin estado" valor={sin} total={props.total} />
      </ul>
    </div>
  );
}

interface ItemProps {
  color: 'ok' | 'partial' | 'fail' | 'neutral';
  icon: string;
  label: string;
  valor: number;
  total: number;
}

function Item(props: ItemProps) {
  const pct = props.total > 0 ? Math.round((props.valor / props.total) * 100) : 0;
  return (
    <li class={`metricas-item color-${props.color}`}>
      <span class="metricas-item-dot" aria-hidden="true" />
      <span class="metricas-item-label">{props.icon} {props.label}</span>
      <span class="metricas-item-valor">{props.valor}</span>
      <span class="metricas-item-pct">{pct}%</span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Donut chart (SVG)
// ---------------------------------------------------------------------------

interface DonutProps {
  segments: ReadonlyArray<{ value: number; color: string }>;
  size: number;
  stroke: number;
  children?: ComponentChildren;
}

function Donut(props: DonutProps) {
  const radius = (props.size - props.stroke) / 2;
  const cx = props.size / 2;
  const cy = props.size / 2;
  const circumference = 2 * Math.PI * radius;
  const total = props.segments.reduce((s, x) => s + x.value, 0);

  // No data: render an empty grey ring with a hint text via children.
  if (total === 0) {
    return (
      <svg
        class="donut"
        width={props.size}
        height={props.size}
        viewBox={`0 0 ${props.size} ${props.size}`}
        aria-hidden="true"
      >
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="var(--border)"
          stroke-width={props.stroke}
        />
        {props.children}
      </svg>
    );
  }

  let offset = 0;
  const arcs = props.segments
    .filter((s) => s.value > 0)
    .map((seg, i) => {
      const segLen = (seg.value / total) * circumference;
      const dashArray = `${segLen} ${circumference - segLen}`;
      const dashOffset = -offset;
      offset += segLen;
      return (
        <circle
          key={i}
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke={seg.color}
          stroke-width={props.stroke}
          stroke-dasharray={dashArray}
          stroke-dashoffset={dashOffset}
          transform={`rotate(-90 ${cx} ${cy})`}
        />
      );
    });

  return (
    <svg
      class="donut"
      width={props.size}
      height={props.size}
      viewBox={`0 0 ${props.size} ${props.size}`}
      aria-hidden="true"
    >
      <circle
        cx={cx}
        cy={cy}
        r={radius}
        fill="none"
        stroke="var(--border)"
        stroke-width={props.stroke}
      />
      {arcs}
      {props.children}
    </svg>
  );
}
