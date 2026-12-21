'use client'

/**
 * The HISTORY card of the picture desk: every version of the picture, the newest at the top, as it looked. A click goes back
 * to it (the versions after it stay: going back is a version too). What runs now is listed above them.
 */
import { Feather } from '@/components/Feather'
import type { Job } from './usePicture'

export interface Version { id: string; note: string; at: string; thumb?: string; current?: boolean }

const when = (iso: string) => {
  const d = new Date(iso), today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export function History({ versions, first, go, url, jobs, seconds, stop }: { versions: Version[]; first: string; go: (i: number) => void; url: (f: string) => string; jobs: Job[]; seconds: (j: Job) => number; stop: (id: number) => void }) {
  const list = versions.length ? versions.map((v, i) => ({ v, i })).reverse() : null
  return (
    <section className="pe-panel" aria-label="History">
      <header className="pe-cardhead"><span className="pe-cardtitle"><Feather name="clock" size={14} />History</span><span className="pe-count">{Math.max(1, versions.length)}</span></header>
      <div className="pe-scroll">
        <ol className="pe-hist">
          {jobs.map((j) => (
            <li key={`j${j.id}`} className="running">
              <span className="pe-histthumb"><span className="pe-spin" /></span>
              <span className="pe-histwhat"><b>{j.label}</b><small>{j.since === null ? 'next' : `${Math.floor(seconds(j) / 60)}:${String(seconds(j) % 60).padStart(2, '0')}${j.behind ? ' · in the background' : ''}`}</small></span>
              {!j.behind && <button className="pe-ic" onClick={() => stop(j.id)} title="Stop it: the picture stays as it was" aria-label={`Stop ${j.label}`}><Feather name="x" size={13} /></button>}
            </li>
          ))}
          {list ? list.map(({ v, i }) => (
            <li key={v.id} className={v.current ? 'on' : ''}>
              <button onClick={() => go(i)} disabled={v.current} title={v.current ? 'This is how it is now' : 'Back to this version'}>
                <span className="pe-histthumb">{v.thumb && <img src={url(v.thumb)} alt="" draggable={false} />}</span>
                <span className="pe-histwhat"><b>{v.note}</b><small>{when(v.at)}</small></span>
              </button>
            </li>
          )) : (
            <li className="on"><span className="pe-histthumb"><img src={url(first)} alt="" draggable={false} /></span><span className="pe-histwhat"><b>Original</b><small>as it came</small></span></li>
          )}
        </ol>
      </div>
    </section>
  )
}
