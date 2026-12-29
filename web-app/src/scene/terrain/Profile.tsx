import { useMemo, useState } from 'react'
import { Mountain, X } from 'lucide-react'
import { propagation } from '../../engine/rf/propagation'
import { edit, nameOf, useArena } from '../../store/arena'

export function Profile() {
  const { terrain: t, nodes, selected, target, radio } = useArena()
  const [point, setPoint] = useState<number>()
  const tx = nodes.find((n) => n.id === selected)!,
    rx = nodes.find((n) => n.id === target)!
  const path = useMemo(
    () =>
      propagation({
        tx,
        rx,
        getElevation: t.getElevation,
        frequencyMHz: tx.frequencyMHz ?? radio.frequencyMHz,
        sampleStepM: t.sampleStepM,
        diffraction: 'bullington',
      }),
    [tx, rx, radio, t],
  )
  const { profile, losClear, fresnelClear, diffractionDb, distanceM, fsplDb } = path
  let low = Infinity,
    high = -Infinity
  for (const p of profile) {
    low = Math.min(low, p.elevationM, p.losM - p.fresnelM)
    high = Math.max(high, p.elevationM, p.losM + p.fresnelM)
  }
  const x = (i: number) => 52 + (560 * i) / (profile.length - 1)
  const y = (v: number) => 208 - (178 * (v - low)) / (high - low || 1)
  const line = (sign: number) => profile.map((p, i) => x(i) + ',' + y(p.losM + sign * p.fresnelM))
  const top = line(1),
    bottom = line(-1)
  // Outline crossings even when a narrow Fresnel zone is smaller than one pixel.
  const mid = profile[Math.floor(profile.length / 2)]!
  const p = point === undefined ? mid : (profile[point] ?? mid)
  const blocked = profile
    .flatMap((p, i) =>
      p.clearanceM < p.fresnelM
        ? ['M' + x(i) + ' ' + y(p.losM - p.fresnelM) + 'V' + y(p.losM + p.fresnelM)]
        : [],
    )
    .join('')
  return (
    <section className="modal plate profile" role="dialog" aria-label="Mặt cắt đường truyền">
      <div className="row">
        <Mountain />
        <h2>LOS & Fresnel</h2>
        <button aria-label="Đóng" onClick={() => edit({ panel: null })}>
          <X />
        </button>
      </div>
      <div className="row pair">
        {[true, false].map((first, i) => (
          <select
            key={i}
            aria-label={first ? 'Node đầu' : 'Node cuối'}
            value={first ? selected : target}
            onChange={(e) => {
              setPoint(undefined)
              edit(first ? { selected: +e.target.value } : { target: +e.target.value })
            }}
          >
            {nodes
              .filter((n) => n.id !== (first ? target : selected))
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {nameOf(n.id)}
                </option>
              ))}
          </select>
        ))}
        <strong className={fresnelClear ? 'good' : 'bad'}>
          {!losClear ? 'Bị chắn LOS' : fresnelClear ? 'Thông thoáng' : 'Cắt Fresnel'}
        </strong>
      </div>
      <svg
        viewBox="0 0 648 248"
        width="100%"
        role="img"
        aria-label="Độ cao, đường ngắm và vùng Fresnel bậc 1"
        onPointerLeave={() => setPoint(undefined)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setPoint(
            Math.round(
              Math.min(1, Math.max(0, (((e.clientX - r.left) * 648) / r.width - 52) / 560)) *
                (profile.length - 1),
            ),
          )
        }}
      >
        <defs>
          <linearGradient id="land" x2="0" y2="1">
            <stop stopColor="#55b5a4" />
            <stop offset="1" stopColor="#1c514e" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <path d={'M52 ' + (208 - 178 * f) + 'H612'} stroke="#344555" strokeDasharray="4,4" />
            <text x="42" textAnchor="end" y={212 - 178 * f}>
              {Math.round(low + (high - low) * f)} m
            </text>
            <text x={52 + 560 * f} y="232" textAnchor="middle">
              {(path.horizontalM * f).toFixed(0)} m
            </text>
          </g>
        ))}
        <polygon
          points={'52,208 ' + profile.map((a, i) => x(i) + ',' + y(a.elevationM)).join(' ') + ' 612,208'}
          fill="url(#land)"
        />
        <polygon
          points={[...top, ...bottom.slice().reverse()].join(' ')}
          fill="#34ff9f55"
          stroke="#55edaf"
          strokeWidth="1.6"
        />
        <path
          d={blocked}
          stroke="#ff636c"
          strokeWidth={Math.max(2, 560 / (profile.length - 1) + 0.5)}
          opacity=".85"
        />
        <polyline
          points={line(0).join(' ')}
          fill="none"
          stroke="white"
          strokeWidth="1.8"
          strokeDasharray="5,3"
        />
        <path
          d={'M' + (52 + (560 * p.distanceM) / path.horizontalM) + ' 26V208'}
          stroke="#c5e7f8"
          opacity=".7"
        />
      </svg>
      <div className="plot-key">
        <span>Địa hình</span>
        <span>LOS</span>
        <span>Fresnel 1</span>
        <span>Vùng bị cắt</span>
      </div>
      <p className="sample">
        {p.distanceM.toFixed(1)} m · Cao độ {p.elevationM.toFixed(1)} m · Bán kính {p.fresnelM.toFixed(1)} m ·
        Hở LOS {p.clearanceM.toFixed(1)} m
      </p>
      <div className="metrics">
        {[
          ['Khoảng cách', distanceM, 'm'],
          ['FSPL', fsplDb, 'dB'],
          ['Nhiễu xạ', diffractionDb, 'dB'],
        ].map(([k, v, u]) => (
          <div key={k}>
            <small>{k}</small>
            <b>
              {Number(v).toFixed(2)} {u}
            </b>
          </div>
        ))}
      </div>
    </section>
  )
}
