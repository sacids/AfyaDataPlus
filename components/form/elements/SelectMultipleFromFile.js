// components/form/elements/SelectMultipleFromFile.js
import { MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator, Modal, Pressable, ScrollView,
  Text, TextInput, View,
} from 'react-native';

import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import {
  evaluateChoiceFilter,
  getOptionLabel,
  loadCsvForProject,
  resolveFileName,
} from '../../../lib/form/csvHelpers';
import { getLabel } from '../../../lib/form/utils';
import useProjectStore from '../../../store/projectStore';
import { useFormStore } from '../../../store/useFormStore';

const SelectMultipleFromFile = ({ element, globalValue }) => {
  const updateField = useFormStore(s => s.updateField);
  const language = useFormStore(s => s.language);
  const fieldError = useFormStore(s => s.errors[element.name]);
  const schemaLanguage = useFormStore(s => s.schema.form_defn.languages);
  const { currentProject } = useProjectStore();

  const { t } = useTranslation();
  const theme = useTheme();
  const styles = useMemo(() => getStyles(theme), [theme]);

  const appearance = (element.appearance || '').toLowerCase();
  const isMinimal = appearance.includes('minimal');
  const isAutocomplete = appearance.includes('autocomplete');

  // ----------------------------------------------------------------
  // CSV loading
  // ----------------------------------------------------------------
  const [allOptions, setAllOptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [filterText, setFilterText] = useState('');
  const [modalVisible, setModalVisible] = useState(false);

  const fileName = useMemo(() => resolveFileName(element), [element]);

  useEffect(() => {
    let cancelled = false;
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
        const rows = await loadCsvForProject(currentProject.project, fileName);
        if (cancelled) return;
        if (!rows) setLoadError(`File "${fileName}" not synced to this device`);
        else setAllOptions(rows);
      } catch (err) {
        console.error('SelectMultipleFromFile:', err);
        if (!cancelled) setLoadError(err.message || 'Failed to load file');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [fileName, currentProject?.project]);

  // ----------------------------------------------------------------
  // choice_filter
  // ----------------------------------------------------------------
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
    (a, b) => a === b,
  );

  const filteredOptions = useMemo(() => {
    if (!element.choice_filter || !allOptions.length) return allOptions;
    const formData = useFormStore.getState().formData;
    return allOptions.filter(row =>
      evaluateChoiceFilter(element.choice_filter, formData, row),
    );
  }, [allOptions, element.choice_filter, dependencyValuesString]);

  const visibleOptions = useMemo(() => {
    if (!isAutocomplete || !filterText.trim()) return filteredOptions;
    const needle = filterText.trim().toLowerCase();
    return filteredOptions.filter(o => {
      const lbl = getOptionLabel(o, language).toLowerCase();
      const name = String(o.name ?? '').toLowerCase();
      return lbl.includes(needle) || name.includes(needle);
    });
  }, [filteredOptions, filterText, isAutocomplete, language]);

  // ----------------------------------------------------------------
  // Local selection state + debounced sync
  // ----------------------------------------------------------------
  const [localSelected, setLocalSelected] = useState(
    new Set(Array.isArray(globalValue) ? globalValue : []),
  );
  const lastCommittedValue = useRef(JSON.stringify(Array.from(localSelected)));
  const timerRef = useRef(null);

  useEffect(() => {
    const globalStr = JSON.stringify(globalValue || []);
    if (globalStr !== lastCommittedValue.current) {
      setLocalSelected(new Set(Array.isArray(globalValue) ? globalValue : []));
      lastCommittedValue.current = globalStr;
    }
  }, [globalValue]);

  const syncToStore = useCallback((currentSet) => {
    const arr = Array.from(currentSet);
    const newStr = JSON.stringify(arr);
    if (newStr !== lastCommittedValue.current) {
      lastCommittedValue.current = newStr;
      updateField(element.name, arr);
    }
  }, [element.name, updateField]);

  const schedule = useCallback((next) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => syncToStore(next), 350);
  }, [syncToStore]);

  const handleToggle = useCallback((optionName) => {
    setLocalSelected(prev => {
      const next = new Set(prev);
      if (next.has(optionName)) next.delete(optionName);
      else next.add(optionName);
      schedule(next);
      return next;
    });
  }, [schedule]);

  const handleRemoveChip = useCallback((optionName) => {
    setLocalSelected(prev => {
      const next = new Set(prev);
      next.delete(optionName);
      schedule(next);
      return next;
    });
  }, [schedule]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  // Chips resolve labels from the FULL list, not the filtered subset,
  // so a changing choice_filter never blanks a chip.
  const selectedLabels = useMemo(() => {
    return Array.from(localSelected).map(name => {
      const opt = allOptions.find(o => o.name === name);
      return { name, label: opt ? getOptionLabel(opt, language) : name };
    });
  }, [localSelected, allOptions, language]);

  // ----------------------------------------------------------------
  // Render helpers
  // ----------------------------------------------------------------
  const label = getLabel(element, 'label', language, schemaLanguage);
  const hint = getLabel(element, 'hint', language, schemaLanguage);

  const renderLabel = () => label && (
    <View style={styles.labelContainer}>
      {element.required && <Text style={styles.required}>*</Text>}
      <Text style={styles.label}>{label}</Text>
    </View>
  );
  const renderHint = () => hint && <Text style={styles.hint}>{hint}</Text>;
  const renderError = () => fieldError && (
    <Text style={styles.errorText}>{fieldError}</Text>
  );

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

  const renderOptionRow = (option) => {
    const isSelected = localSelected.has(option.name);
    return (
      <Pressable
        key={option.name}
        hitSlop={10}
        style={({ pressed }) => [
          styles.checkboxContainer,
          { opacity: pressed ? 0.7 : 1.0 },
        ]}
        onPress={() => handleToggle(option.name)}
      >
        <MaterialCommunityIcons
          name={isSelected ? 'checkbox-marked-outline' : 'checkbox-blank-outline'}
          size={24}
          color={isSelected ? theme.colors.primary : styles.inputBase.borderColor}
        />
        <Text style={styles.checkboxLabel}>
          {getOptionLabel(option, language)}
        </Text>
      </Pressable>
    );
  };

  const renderChips = () => (
    <View style={styles.selectedChipsContainer}>
      {selectedLabels.length > 0 ? (
        selectedLabels.map(({ name, label: itemLabel }) => (
          <View key={name} style={styles.selectedChip}>
            <Text style={styles.selectedChipText}>{itemLabel}</Text>
            <Pressable onPress={() => handleRemoveChip(name)} hitSlop={8}>
              <MaterialCommunityIcons
                name="close-circle"
                size={18}
                color={theme.colors.text}
              />
            </Pressable>
          </View>
        ))
      ) : (
        <Text style={styles.placeholderText}>None selected</Text>
      )}
    </View>
  );

  // ----------------------------------------------------------------
  // Autocomplete — search box + chips + bounded scroll list
  // ----------------------------------------------------------------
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
            style={{ borderWidth: 0 }}
          />
        </View>

        {selectedLabels.length > 0 && (
          <View style={{ marginTop: 8 }}>
            {renderChips()}
          </View>
        )}

        <View style={{ maxHeight: 260, marginTop: 6 }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {visibleOptions.length === 0 ? (
              <Text style={[styles.hint, { padding: 8 }]}>
                No matches for {filterText}
              </Text>
            ) : (
              visibleOptions.map(renderOptionRow)
            )}
          </ScrollView>
        </View>

        {renderError()}
      </View>
    );
  }

  // ----------------------------------------------------------------
  // Minimal appearance — chips + modal picker
  // ----------------------------------------------------------------
  if (isMinimal) {
    return (
      <>
        {renderLabel()}
        {renderHint()}

        <View style={[styles.inputBase, fieldError ? styles.inputError : null]}>
          {renderChips()}

          <Pressable
            style={({ pressed }) => [
              styles.minimalSelectButton,
              { opacity: pressed ? 0.8 : 1 },
            ]}
            onPress={() => setModalVisible(true)}
          >
            <Text style={styles.minimalSelectButtonText}>
              {t('formElements:selectMultiple')}
            </Text>
            <MaterialCommunityIcons
              name="chevron-down"
              size={20}
              color={theme.colors.text}
            />
          </Pressable>
        </View>

        {renderError()}

        <Modal
          visible={modalVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setModalVisible(false)}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => setModalVisible(false)}
          >
            <View style={styles.modalContainer}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>
                  {label || 'Select options'}
                </Text>
                <Pressable onPress={() => setModalVisible(false)} hitSlop={10}>
                  <MaterialCommunityIcons
                    name="close"
                    size={24}
                    color={theme.colors.text}
                  />
                </Pressable>
              </View>

              <ScrollView
                style={styles.modalScrollView}
                showsVerticalScrollIndicator
              >
                {filteredOptions.map(renderOptionRow)}
              </ScrollView>

              <View style={styles.modalFooter}>
                <Pressable
                  style={styles.modalDoneButton}
                  onPress={() => setModalVisible(false)}
                >
                  <Text style={styles.modalDoneButtonText}>
                    {t('common:done', { defaultValue: 'Done' })}
                  </Text>
                </Pressable>
              </View>
            </View>
          </Pressable>
        </Modal>
      </>
    );
  }

  // ----------------------------------------------------------------
  // Default — bounded scrollable checkbox list
  // ----------------------------------------------------------------
  return (
    <View style={styles.container}>
      {renderLabel()}
      {renderHint()}
      <View style={[
        styles.inputBase,
        styles.selectMultiple,
        fieldError ? styles.inputError : null,
        { maxHeight: 320, paddingVertical: 0 },
      ]}>
        <ScrollView nestedScrollEnabled>
          {filteredOptions.map(renderOptionRow)}
        </ScrollView>
      </View>
      {renderError()}
    </View>
  );
};

export default React.memo(SelectMultipleFromFile);