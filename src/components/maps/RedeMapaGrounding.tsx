import React, { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { PrestadorCNES } from '../../types/cimes';
import { MUNICIPIOS_CIMES } from '../../data/initialState';
import {
  getZeroSlotCapacityBottlenecks,
  isProviderZeroSlots,
} from '../../utils/cimesUtils';
import { getAuthHeaders } from '../../services/authSessionService';

interface RedeMapaGroundingProps {
  prestadores: PrestadorCNES[];
  onOpenFichaCNES?: (cnes: string) => void;
}

interface GeocodedClinic {
  prestador: PrestadorCNES;
  position: { lat: number; lng: number };
  formattedAddress: string;
}

interface GroundingSource {
  title: string;
  uri: string;
  placeId?: string;
  snippets: string[];
}

interface GroundingResult {
  text: string;
  sources: GroundingSource[];
}

// Coordenada administrativa de referência da sede do CIMES (Salinas/MG)
const SALINAS_CENTER = { lat: -16.1711, lng: -42.2903 };

interface ClinicMarkerItemProps {
  item: GeocodedClinic;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
  onOpenFichaCNES?: (cnes: string) => void;
}

const ClinicMarkerItem: React.FC<ClinicMarkerItemProps> = ({
  item,
  isSelected,
  onSelect,
  onClose,
  onOpenFichaCNES,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const { prestador, position, formattedAddress } = item;
  const zeroSlots = isProviderZeroSlots(prestador);

  const pinColors = zeroSlots
    ? { bg: '#dc2626', border: '#991b1b', glyph: '#ffffff' }
    : prestador.status === 'CREDENCIADO'
    ? { bg: '#059669', border: '#065f46', glyph: '#ffffff' }
    : prestador.status === 'AGUARDANDO_JURIDICO'
    ? { bg: '#d97706', border: '#92400e', glyph: '#ffffff' }
    : { bg: '#be123c', border: '#881337', glyph: '#ffffff' };

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        onClick={onSelect}
        title={`${prestador.nome} (CNES ${prestador.cnes})${zeroSlots ? ' — ALERTA: 0 vagas livres' : ''}`}
      >
        <div className="flex flex-col items-center">
          {zeroSlots && (
            <span className="mb-0.5 px-1.5 py-0.5 rounded bg-rose-700 text-white border border-white text-[10px] font-bold leading-none shadow-sm whitespace-nowrap inline-flex items-center gap-0.5">
              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
              0 vagas
            </span>
          )}
          <Pin
            background={pinColors.bg}
            borderColor={pinColors.border}
            glyphColor={pinColors.glyph}
            glyph={zeroSlots ? '0' : undefined}
          />
        </div>
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} maxWidth={290} onCloseClick={onClose}>
          <div className="text-xs text-slate-800 space-y-1.5 pr-1">
            <div className="font-bold text-navy-900 leading-snug">{prestador.nome}</div>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
              CNES {prestador.cnes} · {prestador.municipio}/MG
            </div>
            {zeroSlots && (
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 bg-rose-100 text-rose-900 text-[10px] font-bold whitespace-nowrap">
                <AlertTriangle className="w-3 h-3 text-rose-700 shrink-0" />
                Gargalo de Capacidade · 0 vagas livres
              </div>
            )}
            <div className="text-[11px] text-slate-600">{formattedAddress}</div>
            <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px] tabular-nums">
              <span
                className={`font-semibold ${
                  zeroSlots
                    ? 'text-rose-700'
                    : prestador.status === 'CREDENCIADO'
                    ? 'text-emerald-700'
                    : prestador.status === 'AGUARDANDO_JURIDICO'
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}
              >
                {prestador.status === 'CREDENCIADO'
                  ? `Ativo (${prestador.slotsLivres}/${prestador.capacidade}v)`
                  : prestador.status === 'AGUARDANDO_JURIDICO'
                  ? `Em Análise (${prestador.slotsLivres}/${prestador.capacidade}v)`
                  : `Bloqueado (${prestador.slotsLivres}/${prestador.capacidade}v)`}
              </span>
              {onOpenFichaCNES && (
                <button
                  type="button"
                  onClick={() => onOpenFichaCNES(prestador.cnes)}
                  className="text-sky-700 hover:underline font-semibold cursor-pointer"
                >
                  Ficha 360°
                </button>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const RedeMapaGrounding: React.FC<RedeMapaGroundingProps> = ({
  prestadores,
  onOpenFichaCNES,
}) => {
  const [mapsApiKey, setMapsApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || ''
  );
  const [loadingKey, setLoadingKey] = useState(!mapsApiKey);
  const [geocodedClinics, setGeocodedClinics] = useState<GeocodedClinic[]>([]);
  const [geocodingLoading, setGeocodingLoading] = useState(false);
  const [selectedCnes, setSelectedCnes] = useState<string | null>(null);

  // Google Maps Grounding state (Gemini 4 Hydrogen)
  const [municipioRef, setMunicipioRef] = useState('Salinas');
  const [queryInput, setQueryInput] = useState('');
  const [groundingLoading, setGroundingLoading] = useState(false);
  const [groundingError, setGroundingError] = useState<string | null>(null);
  const [groundingResult, setGroundingResult] = useState<GroundingResult | null>(null);
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoLabel, setGeoLabel] = useState<string>('Referência: Região CIMES (Salinas/MG)');

  // Load Maps API key from backend if not injected via VITE_ env var
  useEffect(() => {
    if (mapsApiKey) {
      setLoadingKey(false);
      return;
    }
    let active = true;
    fetch('/api/maps-config')
      .then((r) => (r.ok ? r.json() : { apiKey: '' }))
      .then((data: { apiKey?: string }) => {
        if (active && data?.apiKey) {
          setMapsApiKey(data.apiKey);
        }
      })
      .catch(() => {
        // leave empty and display clean status
      })
      .finally(() => {
        if (active) setLoadingKey(false);
      });
    return () => {
      active = false;
    };
  }, [mapsApiKey]);

  const clinicsToGeocode = useMemo(() => prestadores.slice(0, 12), [prestadores]);
  const bottleneckSummary = useMemo(
    () => getZeroSlotCapacityBottlenecks(prestadores),
    [prestadores]
  );

  // Geocode CNES units via server-side /api/maps/geocode proxy
  useEffect(() => {
    if (!mapsApiKey || clinicsToGeocode.length === 0) return;
    let cancelled = false;
    setGeocodingLoading(true);

    const run = async () => {
      const resolved: GeocodedClinic[] = [];
      for (const p of clinicsToGeocode) {
        if (cancelled) break;
        const addr = p.endereco
          ? `${p.endereco}, ${p.municipio}, MG, Brasil`
          : `${p.nome}, ${p.municipio}, MG, Brasil`;
        try {
          const res = await fetch('/api/maps/geocode', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ address: addr }),
          });
          if (res.status === 429) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            break;
          }
          if (!res.ok) continue;
          const data = (await res.json()) as {
            lat: number;
            lng: number;
            formattedAddress: string;
          };
          if (typeof data.lat === 'number' && typeof data.lng === 'number') {
            resolved.push({
              prestador: p,
              position: { lat: data.lat, lng: data.lng },
              formattedAddress: data.formattedAddress || addr,
            });
          }
        } catch {
          // continue resolving remaining units
        }
      }
      if (!cancelled) {
        setGeocodedClinics(resolved);
        setGeocodingLoading(false);
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [mapsApiKey, clinicsToGeocode]);

  const handleLocateDevice = () => {
    if (!navigator.geolocation) {
      setGroundingError('Geolocalização não disponível neste navegador.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoLabel(
          `GPS do dispositivo (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        );
        setGroundingError(null);
      },
      () => {
        setGeoLabel(`Referência: ${municipioRef}/MG (Sede CIMES)`);
      },
      { timeout: 6000 }
    );
  };

  const runGroundingSearch = async (customPrompt?: string) => {
    const q = (customPrompt ?? queryInput).trim();
    if (!q) return;
    if (customPrompt) setQueryInput(customPrompt);
    setGroundingLoading(true);
    setGroundingError(null);

    try {
      const anchor = userCoords || SALINAS_CENTER;
      const res = await fetch('/api/maps/grounding', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          query: q,
          municipio: municipioRef,
          lat: anchor.lat,
          lng: anchor.lng,
        }),
      });

      if (res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        setGroundingError('Cota excedida para consulta de Maps Grounding.');
        return;
      }

      const data = (await res.json()) as GroundingResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao consultar o Google Maps Grounding.');
      }

      setGroundingResult({
        text: data.text || '',
        sources: Array.isArray(data.sources) ? data.sources : [],
      });
    } catch (err) {
      setGroundingError(
        err instanceof Error ? err.message : 'Erro inesperado ao consultar Google Maps.'
      );
    } finally {
      setGroundingLoading(false);
    }
  };

  const quickQueries = [
    `Hospitais públicos, UPA e centros de diagnóstico em ${municipioRef}, MG`,
    `Pontos de apoio rodoviário e transporte TFD próximos ao centro de ${municipioRef}, MG`,
    `Laboratórios de análises clínicas e farmácias em ${municipioRef}, MG`,
  ];

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* LEFT: INTERACTIVE GOOGLE MAP OF THE ACCREDITED NETWORK */}
      <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-navy-900 inline-flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-sky-700" />
                Mapa Geográfico da Rede Credenciada CNES (CIMES)
              </h2>
              {bottleneckSummary.totalBottlenecks > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-300 bg-rose-100 text-rose-900 text-[11px] font-bold whitespace-nowrap tabular-nums">
                  <AlertTriangle className="w-3 h-3 text-rose-700 shrink-0" />
                  Gargalo: {bottleneckSummary.totalBottlenecks} sem vagas
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Localização real dos estabelecimentos habilitados e alerta imediato de capacidade esgotada (0 vagas).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
              Ativo
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
              Jurídico
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
              <AlertTriangle className="w-3 h-3 text-rose-700" />
              0 vagas (Gargalo)
            </span>
          </div>
        </div>

        <div className="p-4 flex-1 flex flex-col gap-3">
          {loadingKey ? (
            <div className="h-[400px] w-full rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs text-slate-500 gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-sky-700" />
              Carregando configuração do Google Maps...
            </div>
          ) : !mapsApiKey ? (
            <div className="h-[400px] w-full rounded-xl border border-amber-200 bg-amber-50/60 flex flex-col items-center justify-center p-6 text-center text-xs text-amber-950 gap-2">
              <MapPin className="w-6 h-6 text-amber-700" />
              <div className="font-semibold">Chave do Google Maps não detectada no ambiente</div>
              <p className="text-amber-900 max-w-md">
                Verifique se a variável <code className="font-mono">GOOGLE_MAPS_API_KEY</code> ou{' '}
                <code className="font-mono">VITE_GOOGLE_MAPS_API_KEY</code> está ativa no servidor.
              </p>
            </div>
          ) : (
            <div className="h-[400px] w-full rounded-xl overflow-hidden border border-slate-200 relative">
              <APIProvider apiKey={mapsApiKey} language="pt-BR" region="BR">
                <GoogleMap
                  mapId="DEMO_MAP_ID"
                  defaultCenter={SALINAS_CENTER}
                  defaultZoom={9}
                  gestureHandling="greedy"
                  internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                  className="w-full h-full"
                >
                  {geocodedClinics.map((item) => (
                    <ClinicMarkerItem
                      key={item.prestador.cnes}
                      item={item}
                      isSelected={selectedCnes === item.prestador.cnes}
                      onSelect={() => setSelectedCnes(item.prestador.cnes)}
                      onClose={() => setSelectedCnes(null)}
                      onOpenFichaCNES={onOpenFichaCNES}
                    />
                  ))}
                </GoogleMap>
              </APIProvider>
              {geocodingLoading && (
                <div className="absolute bottom-3 left-3 bg-white/95 border border-slate-200 rounded-lg px-3 py-1.5 text-[11px] font-medium text-slate-700 shadow-xs inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-700" />
                  Geocodificando unidades CNES...
                </div>
              )}
            </div>
          )}

          {geocodedClinics.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-500 font-medium mr-1">Unidades no mapa:</span>
              {geocodedClinics.map((item) => {
                const zeroSlots = isProviderZeroSlots(item.prestador);
                return (
                  <button
                    key={item.prestador.cnes}
                    type="button"
                    onClick={() => setSelectedCnes(item.prestador.cnes)}
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
                      selectedCnes === item.prestador.cnes
                        ? 'bg-navy-900 text-white border-navy-900'
                        : zeroSlots
                        ? 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>
                      {item.prestador.municipio} · {item.prestador.cnes}
                    </span>
                    {zeroSlots && (
                      <span
                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold leading-none ${
                          selectedCnes === item.prestador.cnes
                            ? 'bg-rose-600 text-white'
                            : 'bg-rose-700 text-white'
                        }`}
                      >
                        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                        0 vagas
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {bottleneckSummary.totalBottlenecks > 0 && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-rose-900 inline-flex items-center gap-1.5 text-[11px]">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                  Gargalos de Capacidade em Tempo Real ({bottleneckSummary.totalBottlenecks} unidade(s) com 0 vagas livres)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bottleneckSummary.bottleneckProviders.map((p) => (
                  <button
                    key={p.cnes}
                    type="button"
                    onClick={() => {
                      setSelectedCnes(p.cnes);
                      if (onOpenFichaCNES) onOpenFichaCNES(p.cnes);
                    }}
                    className="px-2 py-1 rounded-md border border-rose-300 bg-white hover:bg-rose-100 text-rose-950 text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums"
                  >
                    <span className="font-semibold truncate max-w-[200px]">{p.nome}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-rose-700 font-bold">0/{p.capacidade || 0}v</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT: GOOGLE MAPS GROUNDING PANEL (GEMINI 4 HYDROGEN) */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3.5">
        <div className="border-b border-slate-200 pb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-navy-900 inline-flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-emerald-700" />
              Apoio Logístico TFD & Rede (Google Maps Grounding)
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Consulte pontos reais de saúde, apoio rodoviário TFD, farmácias e rotas nos 14 municípios
            consorciados com links verificados do Google Maps.
          </p>
        </div>

        {/* Municipality Anchor & Optional GPS */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={municipioRef}
            onChange={(e) => {
              setMunicipioRef(e.target.value);
              setUserCoords(null);
              setGeoLabel(`Referência: ${e.target.value}/MG`);
            }}
            className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs font-medium text-slate-800"
          >
            {MUNICIPIOS_CIMES.map((m) => (
              <option key={m} value={m}>
                {m}/MG
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleLocateDevice}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <Navigation className="w-3 h-3 text-sky-700" />
            Usar Minha Localização
          </button>
          <span className="text-[11px] text-slate-500 truncate">{geoLabel}</span>
        </div>

        {/* Query Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            runGroundingSearch();
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={`Ex: Clínicas de imagem ou ponto TFD em ${municipioRef}/MG...`}
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-sky-600"
            />
          </div>
          <button
            type="submit"
            disabled={groundingLoading || !queryInput.trim()}
            className="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {groundingLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            Consultar
          </button>
        </form>

        {/* Quick TFD / Health Network Prompts */}
        <div className="flex flex-wrap gap-1.5">
          {quickQueries.map((promptText) => (
            <button
              key={promptText}
              type="button"
              disabled={groundingLoading}
              onClick={() => runGroundingSearch(promptText)}
              className="text-left px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-200 text-[11px] text-slate-700 font-medium transition-colors cursor-pointer"
            >
              {promptText}
            </button>
          ))}
        </div>

        {/* Zero CID / LGPD Compliance Notice */}
        <div className="px-3 py-2 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] text-emerald-900 inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>
            <strong>Zero CID / LGPD:</strong> Pesquise apenas endereços, unidades CNES e rotas TFD
            — nunca informe dados pessoais ou clínicos de pacientes.
          </span>
        </div>

        {/* Error Feedback */}
        {groundingError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {groundingError}
          </div>
        )}

        {/* Grounding Answer + Mandatory Clickable Google Maps Links */}
        {groundingResult && (
          <div className="flex-1 overflow-y-auto max-h-[260px] space-y-3 border-t border-slate-100 pt-3 text-xs">
            <div className="text-slate-800 whitespace-pre-wrap leading-relaxed">
              {groundingResult.text}
            </div>

            {groundingResult.sources.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="text-[11px] font-bold text-navy-900">
                  Locais Verificados no Google Maps ({groundingResult.sources.length})
                </div>
                <div className="space-y-1.5">
                  {groundingResult.sources.map((src) => (
                    <div
                      key={src.uri}
                      className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1"
                    >
                      <a
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-sky-700 hover:underline inline-flex items-center gap-1"
                      >
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>{src.title}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                      {src.snippets.length > 0 && (
                        <p className="text-[11px] text-slate-600 line-clamp-2">
                          {src.snippets[0]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
