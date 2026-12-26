import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Database,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  RonaCustomTagEntry,
  RonaTagDictionaryEntry,
  RonaTagDictionaryStatus,
} from './rona-sdk';

type MainTab = 'search' | 'custom';

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatNumber(n?: number): string {
  if (!n || !Number.isFinite(n)) return '0';
  return n.toLocaleString('ko-KR');
}

function normalizePromptList(tags: string[]): string {
  return tags.map((t) => t.trim()).filter(Boolean).join(', ');
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<MainTab>('search');
  const [status, setStatus] = useState<RonaTagDictionaryStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const [errorText, setErrorText] = useState('');

  // Search state
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [results, setResults] = useState<RonaTagDictionaryEntry[]>([]);
  const [totalMatches, setTotalMatches] = useState(0);
  const [searching, setSearching] = useState(false);

  // Prompt tray & copy feedback
  const [promptTags, setPromptTags] = useState<string[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Custom tags state
  const [customTags, setCustomTags] = useState<RonaCustomTagEntry[]>([]);
  const [customFilter, setCustomFilter] = useState('');
  const [editingTag, setEditingTag] = useState('');
  const [formTag, setFormTag] = useState('');
  const [formKo, setFormKo] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [savingCustom, setSavingCustom] = useState(false);
  const [confirmClearDict, setConfirmClearDict] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchSeqRef = useRef(0);
  const autoImportedRef = useRef(false);

  const toast = useCallback((message: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info') => {
    void window.rona?.ui?.toast?.(message, { tone }).catch(() => undefined);
  }, []);

  // Theme sync
  useEffect(() => {
    const applyTheme = (mode: 'light' | 'dark') => {
      if (mode === 'dark') document.documentElement.classList.add('dark');
      else document.documentElement.classList.remove('dark');
    };
    let unsub: (() => void) | undefined;
    if (window.rona?.info?.get) {
      void window.rona.info
        .get()
        .then((info) => {
          if (info?.theme === 'light' || info?.theme === 'dark') applyTheme(info.theme);
        })
        .catch(() => undefined);
    }
    if (window.rona?.ui?.onThemeChange) {
      unsub = window.rona.ui.onThemeChange((mode) => applyTheme(mode));
    }
    return () => {
      try {
        unsub?.();
      } catch {}
    };
  }, []);

  // Hardware back handler
  useEffect(() => {
    if (!window.rona?.navigation?.registerBackHandler) return;
    return window.rona.navigation.registerBackHandler(() => {
      if (confirmClearDict) {
        setConfirmClearDict(false);
        return true;
      }
      if (editingTag) {
        setEditingTag('');
        setFormTag('');
        setFormKo('');
        setFormCategory('');
        setFormDesc('');
        return true;
      }
      if (tab !== 'search') {
        setTab('search');
        return true;
      }
      return false;
    });
  }, [confirmClearDict, editingTag, tab]);

  const copyText = useCallback(
    async (text: string, key: string, toastMsg: string) => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        setCopiedKey(key);
        toast(toastMsg, 'success');
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1400);
      } catch {
        toast('클립보드 복사에 실패했습니다.', 'error');
      }
    },
    [toast]
  );

  const loadCustomTags = useCallback(async () => {
    if (!window.rona?.tags?.listCustomTags) return;
    try {
      const list = await window.rona.tags.listCustomTags();
      setCustomTags(Array.isArray(list) ? list : []);
    } catch {
      setCustomTags([]);
    }
  }, []);

  const runSearch = useCallback(async (q: string, cat: string) => {
    if (!window.rona?.tags?.search) return;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    try {
      const res = await window.rona.tags.search({
        query: q.trim(),
        category: cat === 'all' ? undefined : cat,
        limit: 80,
      });
      if (seq !== searchSeqRef.current) return;
      setResults(Array.isArray(res?.items) ? res.items : []);
      setTotalMatches(typeof res?.total === 'number' ? res.total : res?.items?.length || 0);
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setErrorText(err instanceof Error ? err.message : '태그 검색 중 오류가 발생했습니다.');
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  }, []);

  const importBundledCsv = useCallback(
    async (silent = false) => {
      if (!window.rona?.tags?.importCsv) return;
      setImporting(true);
      setErrorText('');
      setImportMessage('내장 한국어 태그 사전을 불러오는 중...');
      try {
        const res = await fetch('./korean-tags.csv');
        if (!res.ok) {
          throw new Error('번들 태그 사전 파일을 읽지 못했습니다.');
        }
        const csvText = await res.text();
        setImportMessage('사전 인덱스를 기기 저장소에 적재하는 중...');
        const imported = await window.rona.tags.importCsv({
          csvText,
          sourceVersion: '2026-11-10',
          fileName: 'korean-tags.csv',
        });
        if (!imported?.ok) {
          throw new Error(imported?.error || '태그 사전 적재에 실패했습니다.');
        }
        const nextStatus = await window.rona.tags.getStatus();
        setStatus(nextStatus);
        if (!silent) {
          toast(`태그 ${formatNumber(imported.count)}개를 사전에 적재했습니다.`, 'success');
        }
        await runSearch(query, category);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '사전 적재에 실패했습니다.';
        setErrorText(msg);
        toast(msg, 'error');
      } finally {
        setImporting(false);
        setImportMessage('');
      }
    },
    [category, query, runSearch, toast]
  );

  const refreshAll = useCallback(async () => {
    if (!window.rona?.tags?.getStatus) {
      setLoadingStatus(false);
      setErrorText('RONA 호스트 브리지에 연결되지 않았습니다.');
      return;
    }
    setLoadingStatus(true);
    setErrorText('');
    try {
      const st = await window.rona.tags.getStatus();
      setStatus(st);
      await loadCustomTags();
      if ((!st?.installed || (st?.count || 0) === 0) && !autoImportedRef.current) {
        autoImportedRef.current = true;
        setLoadingStatus(false);
        await importBundledCsv(true);
        return;
      }
      await runSearch(query, category);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : '태그 사전 상태를 불러오지 못했습니다.');
    } finally {
      setLoadingStatus(false);
    }
  }, [category, importBundledCsv, loadCustomTags, query, runSearch]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runSearch(query, category);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [query, category, runSearch]);

  const categories = useMemo(() => {
    const base = status?.categories && status.categories.length > 0
      ? status.categories
      : ['인물', '패션', '표정', '신체', '배경', '구도', '행동', '소품', '화풍', '메타'];
    return ['all', ...base.slice(0, 14)];
  }, [status?.categories]);

  const addTagToTray = useCallback(
    (tag: string) => {
      const clean = tag.trim();
      if (!clean) return;
      setPromptTags((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
      toast(`프롬프트에 추가됨: ${clean}`, 'info');
    },
    [toast]
  );

  const handleUploadCustomCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !window.rona?.tags?.importCsv) return;
    setImporting(true);
    setImportMessage(`${file.name} 파일을 분석하고 저장하는 중...`);
    setErrorText('');
    try {
      const csvText = await file.text();
      const res = await window.rona.tags.importCsv({
        csvText,
        sourceVersion: 'custom-file',
        fileName: file.name,
      });
      if (!res?.ok) throw new Error(res?.error || '파일 가져오기에 실패했습니다.');
      const nextStatus = await window.rona.tags.getStatus();
      setStatus(nextStatus);
      toast(`${file.name} 태그 ${formatNumber(res.count)}개를 불러왔습니다.`, 'success');
      await runSearch(query, category);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '파일 가져오기에 실패했습니다.';
      setErrorText(msg);
      toast(msg, 'error');
    } finally {
      setImporting(false);
      setImportMessage('');
    }
  };

  const handleClearDictionary = async () => {
    if (!window.rona?.tags?.clearDictionary) return;
    setConfirmClearDict(false);
    try {
      await window.rona.tags.clearDictionary();
      const nextStatus = await window.rona.tags.getStatus();
      setStatus(nextStatus);
      toast('기본 사전 캐시를 비웠습니다. 커스텀 태그는 유지됩니다.', 'info');
      await runSearch(query, category);
    } catch (err) {
      toast(err instanceof Error ? err.message : '사전 비우기에 실패했습니다.', 'error');
    }
  };

  const handleSaveCustomTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.rona?.tags?.upsertCustomTag) return;
    const tagVal = formTag.trim();
    const koVal = formKo.trim();
    if (!tagVal || !koVal) {
      toast('영문 태그와 한국어 뜻을 모두 입력해 주세요.', 'warning');
      return;
    }
    setSavingCustom(true);
    try {
      const res = await window.rona.tags.upsertCustomTag({
        tag: tagVal,
        ko: koVal,
        category: formCategory.trim() || undefined,
        description: formDesc.trim() || undefined,
      });
      if (!res?.ok) throw new Error('커스텀 태그 저장에 실패했습니다.');
      setEditingTag('');
      setFormTag('');
      setFormKo('');
      setFormCategory('');
      setFormDesc('');
      await loadCustomTags();
      const nextStatus = await window.rona.tags.getStatus();
      setStatus(nextStatus);
      toast('커스텀 태그를 저장했습니다.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : '커스텀 태그 저장에 실패했습니다.', 'error');
    } finally {
      setSavingCustom(false);
    }
  };

  const handleDeleteCustomTag = async (tag: string) => {
    if (!window.rona?.tags?.deleteCustomTag) return;
    try {
      await window.rona.tags.deleteCustomTag(tag);
      await loadCustomTags();
      const nextStatus = await window.rona.tags.getStatus();
      setStatus(nextStatus);
      toast('커스텀 태그를 삭제했습니다.', 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : '삭제에 실패했습니다.', 'error');
    }
  };

  const startEditCustomTag = (item: { tag: string; ko: string; category?: string; description?: string }) => {
    setEditingTag(item.tag);
    setFormTag(item.tag);
    setFormKo(item.ko);
    setFormCategory(item.category || '');
    setFormDesc(item.description || '');
    setTab('custom');
  };

  const filteredCustomTags = useMemo(() => {
    const q = customFilter.trim().toLowerCase();
    if (!q) return customTags;
    return customTags.filter(
      (item) =>
        item.tag.toLowerCase().includes(q) ||
        item.ko.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
    );
  }, [customFilter, customTags]);

  return (
    <div className="min-h-full w-full overflow-x-hidden bg-[var(--kora-bg)] text-[var(--kora-text)] pb-24">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="hidden"
        onChange={handleUploadCustomCsv}
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--kora-border)] bg-[var(--kora-header)] backdrop-blur-md px-4 py-3">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-500">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight">한국어 태그 사전</h1>
              <p className="truncate text-xs text-[var(--kora-text-muted)]">
                {loadingStatus
                  ? '사전 상태 확인 중...'
                  : `총 ${formatNumber(status?.totalCount)}개 · ${formatBytes(status?.sizeBytes)}`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="kora-btn-glass flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
            >
              <Upload className="h-4 w-4" />
              <span>사전 파일</span>
            </button>
            <button
              type="button"
              onClick={() => void importBundledCsv(false)}
              disabled={importing}
              aria-label="기본 사전 다시 적재"
              className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
            >
              <RefreshCw className={`h-4 w-4 ${importing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Main Tabs */}
        <div className="mx-auto mt-3 grid max-w-3xl grid-cols-2 gap-1.5 rounded-xl bg-[var(--kora-surface-2)] p-1">
          <button
            type="button"
            onClick={() => setTab('search')}
            className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors ${
              tab === 'search'
                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                : 'text-[var(--kora-text-secondary)]'
            }`}
          >
            태그 검색
          </button>
          <button
            type="button"
            onClick={() => setTab('custom')}
            className={`min-h-[44px] rounded-lg text-sm font-semibold transition-colors ${
              tab === 'custom'
                ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                : 'text-[var(--kora-text-secondary)]'
            }`}
          >
            커스텀 태그 · {customTags.length}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-4 px-4 pt-4">
        {/* Importing Banner */}
        {importing && (
          <div className="kora-surface flex items-center gap-3 rounded-2xl p-4">
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-[var(--kora-accent)]" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{importMessage || '사전 데이터를 적재하는 중...'}</p>
              <p className="text-xs text-[var(--kora-text-muted)]">
                최초 1회만 적재되며 이후에는 오프라인에서 즉시 검색됩니다.
              </p>
            </div>
          </div>
        )}

        {errorText && (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-500">
            {errorText}
          </div>
        )}

        {/* Dictionary Status Card */}
        <section className="kora-surface rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Database className="h-4 w-4 text-teal-500" />
              <span>사전 적재 상태</span>
            </div>
            <span
              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                status?.installed && (status?.count || 0) > 0
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-amber-500/15 text-amber-500'
              }`}
            >
              {status?.installed && (status?.count || 0) > 0 ? '적재 완료' : '기본 사전 미적재'}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="kora-glass-tile rounded-xl p-2.5">
              <div className="text-[11px] text-[var(--kora-text-muted)]">기본 태그</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums">{formatNumber(status?.count)}</div>
            </div>
            <div className="kora-glass-tile rounded-xl p-2.5">
              <div className="text-[11px] text-[var(--kora-text-muted)]">커스텀 태그</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums">{formatNumber(status?.customCount)}</div>
            </div>
            <div className="kora-glass-tile rounded-xl p-2.5">
              <div className="text-[11px] text-[var(--kora-text-muted)]">저장 용량</div>
              <div className="mt-0.5 text-sm font-bold tabular-nums">{formatBytes(status?.sizeBytes)}</div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--kora-text-muted)]">
            <span className="truncate">
              {status?.fileName ? `적재 소스 · ${status.fileName}` : '번들 태그 사전 대기 중'}
            </span>
            {confirmClearDict ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleClearDictionary()}
                  className="min-h-[44px] rounded-xl bg-rose-500 px-3 text-xs font-semibold text-white"
                >
                  캐시 비우기 확인
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearDict(false)}
                  className="kora-btn-glass min-h-[44px] rounded-xl px-3 text-xs font-semibold"
                >
                  취소
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearDict(true)}
                className="min-h-[44px] rounded-xl px-2.5 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
              >
                기본 사전 비우기
              </button>
            )}
          </div>
        </section>

        {/* Prompt Tray */}
        {promptTags.length > 0 && (
          <section className="kora-surface rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-[var(--kora-accent)]" />
                <span>조합 프롬프트 · {promptTags.length}개</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void copyText(normalizePromptList(promptTags), 'tray', '조합된 프롬프트를 복사했습니다.')
                  }
                  className="kora-btn-primary flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
                >
                  {copiedKey === 'tray' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>전체 복사</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPromptTags([])}
                  aria-label="조합 프롬프트 비우기"
                  className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {promptTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setPromptTags((prev) => prev.filter((t) => t !== tag))}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[var(--kora-accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--kora-accent-text)]"
                >
                  <span>{tag}</span>
                  <X className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          </section>
        )}

        {tab === 'search' ? (
          <section className="space-y-3">
            {/* Search Input */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--kora-text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="한글 뜻 또는 영문 태그 검색 예: 긴 머리, sunset"
                className="kora-input min-h-[46px] w-full rounded-2xl pl-10 pr-11 text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="검색어 지우기"
                  className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-[var(--kora-text-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Category Chips */}
            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`min-h-[40px] rounded-xl px-3 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--kora-accent)] text-[var(--kora-accent-ink)]'
                        : 'kora-btn-glass text-[var(--kora-text-secondary)]'
                    }`}
                  >
                    {cat === 'all' ? '전체' : cat}
                  </button>
                );
              })}
            </div>

            {/* Result Counter */}
            <div className="flex items-center justify-between text-xs text-[var(--kora-text-muted)] px-1">
              <span>
                {searching
                  ? '검색 중...'
                  : query.trim()
                    ? `검색 결과 ${formatNumber(totalMatches)}개`
                    : `인기 태그 ${formatNumber(results.length)}개 표시`}
              </span>
              <span>탭하면 원탭 복사됩니다</span>
            </div>

            {/* Results List */}
            {results.length === 0 && !searching ? (
              <div className="kora-surface rounded-2xl p-8 text-center">
                <p className="text-sm font-semibold">일치하는 태그가 없습니다.</p>
                <p className="mt-1 text-xs text-[var(--kora-text-muted)]">
                  다른 한글 키워드나 영문 철자로 검색하거나 커스텀 태그를 직접 추가해 보세요.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {results.map((item) => {
                  const isCopied = copiedKey === `tag:${item.tag}`;
                  return (
                    <article
                      key={`${item.tag}-${item.isCustom ? 'c' : 'b'}`}
                      className="kora-surface rounded-2xl p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="break-all text-sm font-bold text-[var(--kora-text)]">
                              {item.tag}
                            </span>
                            {item.isCustom && (
                              <span className="rounded-md bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-bold text-teal-500">
                                커스텀
                              </span>
                            )}
                            {item.category && (
                              <span className="rounded-md bg-[var(--kora-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--kora-text-muted)]">
                                {item.category}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs font-medium text-[var(--kora-accent-text)]">
                            {item.keywords || item.ko || '설명 없음'}
                          </p>
                          {item.description && (
                            <p className="mt-0.5 text-xs text-[var(--kora-text-secondary)]">
                              {item.description}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void copyText(item.tag, `tag:${item.tag}`, `복사됨: ${item.tag}`)}
                            className="kora-btn-primary flex min-h-[44px] items-center gap-1 rounded-xl px-3 text-xs font-bold"
                          >
                            {isCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                            <span>{isCopied ? '복사됨' : '복사'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => addTagToTray(item.tag)}
                            aria-label="프롬프트 조합에 추가"
                            className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startEditCustomTag(item)}
                            aria-label="커스텀 태그로 편집"
                            className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <section className="space-y-4">
            {/* Custom Tag Form */}
            <form onSubmit={handleSaveCustomTag} className="kora-surface space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">
                  {editingTag ? '커스텀 태그 수정' : '새 커스텀 태그 추가'}
                </h2>
                {editingTag && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTag('');
                      setFormTag('');
                      setFormKo('');
                      setFormCategory('');
                      setFormDesc('');
                    }}
                    className="min-h-[40px] rounded-xl px-2.5 text-xs text-[var(--kora-text-muted)]"
                  >
                    편집 취소
                  </button>
                )}
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">영문 태그</span>
                  <input
                    type="text"
                    value={formTag}
                    onChange={(e) => setFormTag(e.target.value)}
                    placeholder="예: silver long hair"
                    className="kora-input min-h-[44px] w-full rounded-xl px-3 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">한국어 키워드</span>
                  <input
                    type="text"
                    value={formKo}
                    onChange={(e) => setFormKo(e.target.value)}
                    placeholder="예: 은발 장발, 백발 긴 머리"
                    className="kora-input min-h-[44px] w-full rounded-xl px-3 text-sm"
                  />
                </label>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">카테고리</span>
                  <input
                    type="text"
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    placeholder="예: 패션 · 헤어"
                    className="kora-input min-h-[44px] w-full rounded-xl px-3 text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[var(--kora-text-secondary)]">메모</span>
                  <input
                    type="text"
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.target.value)}
                    placeholder="자주 쓰는 프롬프트 설명"
                    className="kora-input min-h-[44px] w-full rounded-xl px-3 text-sm"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={savingCustom}
                className="kora-btn-primary flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl text-sm font-bold"
              >
                {savingCustom ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                <span>{editingTag ? '커스텀 태그 업데이트' : '커스텀 태그 저장'}</span>
              </button>
            </form>

            {/* Custom Tag Filter */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--kora-text-muted)]" />
              <input
                type="text"
                value={customFilter}
                onChange={(e) => setCustomFilter(e.target.value)}
                placeholder="내 커스텀 태그 필터..."
                className="kora-input min-h-[44px] w-full rounded-2xl pl-10 pr-4 text-sm"
              />
            </div>

            {filteredCustomTags.length === 0 ? (
              <div className="kora-surface rounded-2xl p-8 text-center">
                <p className="text-sm font-semibold">저장된 커스텀 태그가 없습니다.</p>
                <p className="mt-1 text-xs text-[var(--kora-text-muted)]">
                  위 입력 폼에서 나만의 프롬프트 단축 태그를 등록해 두면 자동완성에 즉시 반영됩니다.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {filteredCustomTags.map((item) => (
                  <article key={item.tag} className="kora-surface flex items-center justify-between gap-2 rounded-2xl p-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-all text-sm font-bold">{item.tag}</span>
                        {item.category && (
                          <span className="rounded-md bg-[var(--kora-surface-2)] px-1.5 py-0.5 text-[10px] text-[var(--kora-text-muted)]">
                            {item.category}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs font-medium text-[var(--kora-accent-text)]">{item.ko}</p>
                      {item.description && (
                        <p className="mt-0.5 text-xs text-[var(--kora-text-muted)]">{item.description}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void copyText(item.tag, `custom:${item.tag}`, `복사됨: ${item.tag}`)}
                        aria-label="복사"
                        className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
                      >
                        {copiedKey === `custom:${item.tag}` ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditCustomTag(item)}
                        aria-label="수정"
                        className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCustomTag(item.tag)}
                        aria-label="삭제"
                        className="kora-btn-glass flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
