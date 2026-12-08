// components/forms/SelectOneFromFile.js
import { MaterialIcons } from '@expo/vector-icons';
import { Picker } from '@react-native-picker/picker';
import { File } from 'expo-file-system';
import Papa from 'papaparse';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator, FlatList,
    ScrollView,
    Text, TextInput,
    TouchableOpacity, View
} from 'react-native';

import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import { useFormStore } from '../../../store/useFormStore';

import useProjectStore from '../../../store/projectStore';
import { select } from '../../../utils/database';

// ---------------------------------------------------------------------------
// Module-level CSV cache — keyed by "<local_path>:<version>".
// Re-parses automatically when the file version bumps after a sync.
// ---------------------------------------------------------------------------
const csvCache = new Map();

const loadCsvForProject = async (projectId, fileName) => {
    if (!projectId || !fileName) return null;

    const bare = fileName.replace(/\.csv$/i, '');
    console.log('bare', bare, projectId)
    const rows = await select(
        'project_csv_files',
        'project_id = ? AND name = ?',
        [projectId, fileName],
    );
    const meta = rows[0];
    if (!meta) return null;

    const cacheKey = `${meta.local_path}:${meta.version}`;
    if (csvCache.has(cacheKey)) return csvCache.get(cacheKey);

    const f = new File(meta.local_path);
    if (!f.exists) return null;

    const text = await f.text();
    const { data } = Papa.parse(text, { header: true, skipEmptyLines: true });

    // Drop the cache entry from the previous version of the same file
    for (const k of csvCache.keys()) {
        if (k.startsWith(`${meta.local_path}:`) && k !== cacheKey) csvCache.delete(k);
    }

    csvCache.set(cacheKey, data);
    return data;
};

// ---------------------------------------------------------------------------
// Minimal choice_filter evaluator.
// Handles: column = 'literal' | column = ${field} | AND / OR / comparisons.
// Falls back to "include everything" if the expression can't be parsed.
// ---------------------------------------------------------------------------
const evaluateChoiceFilter = (expr, formData, row) => {
    try {
        let js = expr.replace(/\$\{([^}]+)\}/g, (_, key) => {
            const v = formData[key];
            if (v === undefined || v === null || v === '') return '""';
            if (typeof v === 'number' || typeof v === 'boolean') return String(v);
            return JSON.stringify(String(v));
        });

        // Replace bare column identifiers (longest first to avoid partials)
        Object.keys(row)
            .sort((a, b) => b.length - a.length)
            .forEach(col => {
                const esc = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const re = new RegExp(`\\b${esc}\\b`, 'g');
                const v = row[col];
                const rep = typeof v === 'number' ? String(v) : JSON.stringify(String(v ?? ''));
                js = js.replace(re, rep);
            });

        js = js
            .replace(/\band\b/gi, '&&')
            .replace(/\bor\b/gi, '||')
            .replace(/!=/g, '!==')
            .replace(/([^<>!=])=([^=])/g, '$1===$2');


        return !!new Function('return (' + js + ')')();
    } catch (e) {
        console.warn('choice_filter eval failed:', expr, e);
        return true;
    }
};

const getOptionLabel = (opt, language) => {
    if (!opt) return '';
    if (language) {
        const key = `label::${language}`;
        if (opt[key]) return opt[key];
    }
    return opt.label || opt.name || '';
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
const SelectOneFromFile = ({ element, globalValue }) => {
    const updateField = useFormStore(s => s.updateField);
    const language = useFormStore(s => s.language);
    const fieldError = useFormStore(s => s.errors[element.name]);
    // Project id may live under either selector — fall back gracefully.
    const { currentProject } = useProjectStore();

    const theme = useTheme();
    const styles = getStyles(theme);

    const [allOptions, setAllOptions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(null);
    const [filterText, setFilterText] = useState('');
    const loadedRef = useRef(false);

    // File reference resolution
    const fileName = useMemo(() => {
        if (element.parameters?.file) return element.parameters.file;
        if (element.file) return element.file;
        if (element.fileName) return element.fileName;
        if (typeof element.type === 'string') {
            const m = element.type.match(/from_file\s+(\S+)/);
            if (m) return m[1];
        }
        return null;
    }, [element.parameters?.file, element.file, element.fileName, element.type]);

    // Load CSV once per (project, file)
    useEffect(() => {
        let cancelled = false;
        loadedRef.current = false;
        setLoading(true);
        setLoadError(null);

        (async () => {
            if (!fileName) {
                if (!cancelled) {
                    setLoadError('No CSV file reference on element');
                    setLoading(false);
                }
                return;
            }
            if (!currentProject?.project) {
                if (!cancelled) {
                    setLoadError('Project context unavailable');
                    setLoading(false);
                }
                return;
            }
            try {
                const rows = await loadCsvForProject(currentProject?.project, fileName);
                if (cancelled) return;
                if (!rows) {
                    setLoadError(`File "${fileName}" not synced to this device`);
                } else {
                    setAllOptions(rows);
                    loadedRef.current = true;
                }
            } catch (err) {
                console.error('SelectOneFromFile:', err);
                if (!cancelled) setLoadError(err.message || 'Failed to load file');
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();

        return () => { cancelled = true; };
    }, [fileName, currentProject?.project]);

    // Subscribe to form fields referenced by choice_filter
    const dependencyKeys = useMemo(() => {
        if (!element.choice_filter) return [];
        const matches = element.choice_filter.match(/\${(.*?)}/g) || [];
        return matches.map(m => m.replace(/[${}]/g, ''));
    }, [element.choice_filter]);

    const dependencyValuesString = useFormStore(
        useCallback(
            state => dependencyKeys.map(k => state.formData[k] || '').join('|'),
            [dependencyKeys],
        ),
    );

    const filteredOptions = useMemo(() => {
        if (!element.choice_filter || !allOptions.length) return allOptions;
        const formData = useFormStore.getState().formData;
        return allOptions.filter(row =>
            evaluateChoiceFilter(element.choice_filter, formData, row),
        );
    }, [allOptions, element.choice_filter, dependencyValuesString]);

    // Autocomplete filtering
    const isAutocomplete = !!element.appearance?.includes('autocomplete');
    const visibleOptions = useMemo(() => {
        if (!isAutocomplete || !filterText.trim()) return filteredOptions;
        const needle = filterText.trim().toLowerCase();
        return filteredOptions.filter(o => {
            const label = getOptionLabel(o, language).toLowerCase();
            const name = String(o.name ?? '').toLowerCase();
            return label.includes(needle) || name.includes(needle);
        });
    }, [filteredOptions, filterText, isAutocomplete, language]);

    // ------------------------------------------------------------------ //
    // Render helpers
    // ------------------------------------------------------------------ //
    const label = getOptionLabel(element, language);
    const hint = element.hint?.[language] || element.hint;

    const selectedValue = typeof globalValue === 'string' ? globalValue : null;

    const handleSelect = useCallback(
        (optionValue) => {
            const next = selectedValue === optionValue ? null : optionValue;
            requestAnimationFrame(() => updateField(element.name, next));
        },
        [selectedValue, updateField, element.name],
    );

    const renderLabel = () =>
        label && (
            <View style={styles.labelContainer}>
                {element.required && <Text style={styles.required}>*</Text>}
                <Text style={styles.label}>{label}</Text>
            </View>
        );
    const renderHint = () => hint && <Text style={styles.hint}>{hint}</Text>;
    const renderError = () =>
        fieldError && <Text style={styles.errorText}>{fieldError}</Text>;

    const renderStatus = () => {
        if (loading) {
            return (
                <View style={{ padding: 12, alignItems: 'center' }}>
                    <ActivityIndicator color={theme.colors.primary} />
                    <Text style={styles.hint}>Loading options…</Text>
                </View>
            );
        }
        if (loadError) {
            return (
                <View style={{ padding: 12 }}>
                    <Text style={styles.errorText}>{loadError}</Text>
                </View>
            );
        }
        if (filteredOptions.length === 0) {
            return (
                <View style={{ padding: 12 }}>
                    <Text style={styles.hint}>No options available</Text>
                </View>
            );
        }
        return null;
    };

    const status = renderStatus();
    if (status) {
        return (
            <View style={styles.container}>
                {renderLabel()}
                {renderHint()}
                {status}
                {renderError()}
            </View>
        );
    }

    // ------------------------------------------------------------------ //
    // Picker appearance
    // ------------------------------------------------------------------ //
    const isPicker = element.appearance?.includes('picker')
        || element.appearance?.includes('dropdown')
        || element.appearance?.includes('minimal');

    if (isPicker) {
        return (
            <View style={styles.container}>
                {renderLabel()}
                {renderHint()}
                <View style={[
                    styles.inputBase,
                    styles.pickerContainer,
                    fieldError ? styles.inputError : null,
                ]}>
                    <Picker
                        selectedValue={selectedValue}
                        onValueChange={handleSelect}
                        style={styles.picker}
                        mode="dropdown"
                    >
                        <Picker.Item label="Select an option..." value={null} />
                        {visibleOptions.map(o => (
                            <Picker.Item
                                key={o.name}
                                label={getOptionLabel(o, language)}
                                value={o.name}
                            />
                        ))}
                    </Picker>
                </View>
                {renderError()}
            </View>
        );
    }

    // ------------------------------------------------------------------ //
    // Autocomplete — search box + filtered list (virtualised)
    // ------------------------------------------------------------------ //
    if (isAutocomplete) {
        return (
            <View style={styles.container}>
                {renderLabel()}
                {renderHint()}
                <View style={[
                    styles.inputBase,
                    fieldError ? styles.inputError : null,
                    { paddingVertical: 0 },
                ]}>
                    <TextInput
                        value={filterText}
                        onChangeText={setFilterText}
                        placeholder="Type to search…"
                        placeholderTextColor={theme.colors?.muted || '#999'}
                        style={[{ borderWidth: 0 }]}
                    />
                </View>
                <View style={[{ maxHeight: 260, marginTop: 6 }, styles.checkboxContainer]}>
                    <ScrollView
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled
                    >
                        {visibleOptions.length === 0 ? (
                            <Text style={[styles.hint, { padding: 8 }]}>
                                No matches for {filterText}
                            </Text>
                        ) : (
                            visibleOptions.map((item, i) => {
                                const selected = selectedValue === item.name;
                                return (
                                    <TouchableOpacity
                                        key={`${item.name || i}`}
                                        style={[styles.checkboxContainer, { backgroundColor: 'transparent' }]}
                                        onPress={() => handleSelect(item.name)}
                                    >
                                        <MaterialIcons
                                            name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
                                            size={22}
                                            color={selected
                                                ? theme.colors.primary
                                                : styles.inputBase?.borderColor || '#ccc'}
                                        />
                                        <Text style={styles.checkboxLabel}>
                                            {getOptionLabel(item, language)}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })
                        )}
                    </ScrollView>
                </View>
                {renderError()}
            </View>
        );
    }

    // ------------------------------------------------------------------ //
    // Default — radio list (virtualised for large lists)
    // ------------------------------------------------------------------ //
    return (
        <View style={styles.container}>
            {renderLabel()}
            {renderHint()}
            <View style={[
                styles.inputBase,
                fieldError ? styles.inputError : null,
                { maxHeight: 300, paddingVertical: 0 },
            ]}>
                <FlatList
                    data={visibleOptions}
                    keyExtractor={(o, i) => `${o.name || i}`}
                    renderItem={({ item }) => {
                        const selected = selectedValue === item.name;
                        return (
                            <TouchableOpacity
                                style={styles.checkboxContainer}
                                onPress={() => handleSelect(item.name)}
                            >
                                <MaterialIcons
                                    name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
                                    size={24}
                                    color={selected
                                        ? theme.colors.primary
                                        : styles.inputBase?.borderColor || '#ccc'}
                                />
                                <Text style={styles.checkboxLabel}>
                                    {getOptionLabel(item, language)}
                                </Text>
                            </TouchableOpacity>
                        );
                    }}
                />
            </View>
            {renderError()}
        </View>
    );
};

export default memo(SelectOneFromFile);