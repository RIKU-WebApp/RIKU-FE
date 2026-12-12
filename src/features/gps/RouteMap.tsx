import { useLayoutEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { LocateFixed, Map as MapIcon, Maximize, Minus, Plus } from 'lucide-react';
import type { TrackPoint } from './metrics';
import 'leaflet/dist/leaflet.css';
import './routeMap.css';

type Props = { points: TrackPoint[]; count: number; live: boolean };

const green = '#124531';
const coordinates = ({ lat, lng }: TrackPoint): L.LatLngTuple => [lat, lng];

function createView(container: HTMLDivElement) {
  const map = L.map(container, {
    attributionControl: false,
    zoomControl: false,
    scrollWheelZoom: false,
    zoomAnimation: false,
    maxZoom: 19,
  });
  return {
    map,
    drawn: 0,
    live: false,
    bounds: L.latLngBounds([]),
    line: null as L.Polyline | null,
    start: L.circleMarker([0, 0], {
      color: 'white',
      fillColor: green,
      fillOpacity: 1,
      interactive: false,
      radius: 9,
    }),
    end: L.circleMarker([0, 0], {
      color: green,
      fillColor: '#c5fa70',
      fillOpacity: 1,
      interactive: false,
      radius: 6,
    }),
  };
}

type View = ReturnType<typeof createView>;

function frame({ map, bounds }: View) {
  map.fitBounds(bounds, {
    maxZoom: 18,
    paddingTopLeft: [26, 64],
    paddingBottomRight: [58, 52],
    animate: false,
  });
}

function draw(view: View, points: TrackPoint[], count: number) {
  const { map, start, end, bounds } = view;
  for (let i = view.drawn; i < count; i++) {
    const point = points[i];
    const split = i === 0 || point.segment !== points[i - 1].segment;
    // Leaflet reprojects a whole polyline on each append. Bound the work per fix
    // and carry over a single point only at chunk boundaries within a segment.
    if (split || !view.line || i % 512 === 0) {
      view.line = L.polyline(split ? [] : [coordinates(points[i - 1])], {
        color: green,
        weight: 5,
        interactive: false,
      }).addTo(map);
    }
    view.line.addLatLng(coordinates(point));
    bounds.extend(coordinates(point));
  }
  if (!view.drawn) start.setLatLng(coordinates(points[0])).addTo(map);
  end.setLatLng(coordinates(points[count - 1])).addTo(map);
  view.drawn = count;
}

export default function RouteMap({ points, count, live }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<View | null>(null);
  const [following, setFollowing] = useState(true);
  const [tiles, setTiles] = useState<'off' | 'on' | 'failed'>('off');

  useLayoutEffect(() => {
    if (!container.current) return;
    const current = createView(container.current);
    view.current = current;
    current.map.on('dragstart', () => setFollowing(false));
    return () => {
      current.map.remove();
      view.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const current = view.current;
    if (!current || !count) return;
    const first = !current.drawn;
    const { map, start, end } = current;
    draw(current, points, count);
    if (live && following) {
      if (!current.live) map.setView(end.getLatLng(), 17);
      else if (!map.getBounds().pad(-0.28).contains(end.getLatLng())) {
        map.panTo(end.getLatLng(), { animate: false });
      }
    } else if (first || (current.live && !live)) {
      frame(current);
    }
    current.live = live;
    start.bringToFront();
    end.bringToFront();
  }, [points, count, live, following]);

  useLayoutEffect(() => {
    if (tiles !== 'on' || !view.current) return;
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      referrerPolicy: 'origin',
    });
    const fail = () => setTiles('failed');
    layer.on('tileerror', fail).addTo(view.current.map);
    return () => {
      layer.off('tileerror', fail);
      layer.remove();
    };
  }, [tiles]);

  function toggleTiles() {
    if (tiles === 'on') setTiles('off');
    else if (
      window.confirm(
        '지도 배경을 켜면 IP 주소와 화면에 표시할 지도 영역이 OpenStreetMap에 전달됩니다. 지도 없이도 경로를 확인할 수 있습니다. 동의하고 지도를 켤까요?'
      )
    ) {
      setTiles('on');
    }
  }

  function toggleFollow() {
    const current = view.current;
    if (current && !following) {
      current.map.setView(current.end.getLatLng(), 17, { animate: false });
    }
    setFollowing(!following);
  }

  return (
    <>
      <div className="gps-route" role="group" aria-label="러닝 경로">
        <div ref={container} className="gps-route-surface" />
        <div className="gps-route-tools">
          <button type="button" onClick={toggleTiles} aria-pressed={tiles === 'on'}>
            <MapIcon size={16} aria-hidden />
            {tiles === 'on' ? '지도 끄기' : '지도 켜기'}
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowing(false);
              if (view.current) frame(view.current);
            }}
          >
            <Maximize size={15} aria-hidden />
            전체 보기
          </button>
          {live && (
            <button
              type="button"
              aria-label="현재 위치 따라가기"
              aria-pressed={following}
              onClick={toggleFollow}
            >
              <LocateFixed size={19} />
            </button>
          )}
        </div>
        <div className="gps-route-zoom">
          <button type="button" aria-label="확대" onClick={() => view.current?.map.zoomIn()}>
            <Plus size={19} />
          </button>
          <button type="button" aria-label="축소" onClick={() => view.current?.map.zoomOut()}>
            <Minus size={19} />
          </button>
        </div>
        <div className="gps-route-legend">
          <span>출발</span>
          <span>{live ? '현재' : '끝'}</span>
        </div>
        {tiles === 'on' && (
          <a
            className="gps-route-credit"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
          >
            © OpenStreetMap contributors
          </a>
        )}
      </div>
      {tiles === 'failed' && <p role="status">지도를 불러오지 못해 경로만 표시합니다.</p>}
    </>
  );
}
