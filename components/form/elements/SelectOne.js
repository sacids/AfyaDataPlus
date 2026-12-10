import { MaterialIcons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import { Picker } from '@react-native-picker/picker';
import { memo, useCallback, useMemo, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import { getLabel } from '../../../lib/form/utils';
import { useFormStore } from '../../../store/useFormStore';

const SelectOne = ({ element, globalValue }) => {

    // 1. STORE SELECTORS
    const updateField = useFormStore(state => state.updateField);
    const language = useFormStore(state => state.language);
    const fieldError = useFormStore(state => state.errors[element.name]);
    const schemaLanguage = useFormStore(state => state.schema.form_defn.languages);

    const theme = useTheme();
    const styles = getStyles(theme);

    const getFilteredOptions = useFormStore(state => state.getFilteredOptions);

    // 2. Subscribe to values referenced by choice_filter
    const dependencyKeys = useMemo(() => {
        if (!element.choice_filter) return [];
        const matches = element.choice_filter.match(/\${(.*?)}/g) || [];
        return matches.map(m => m.replace(/[${}]/g, ''));
    }, [element.choice_filter]);

    const dependencyValuesString = useFormStore(
        useCallback(
            (state) => dependencyKeys.map(key => state.formData[key] || '').join('|'),
            [dependencyKeys]
        )
    );

    // 3. Recalculate options only when dependencies change
    const availableOptions = useMemo(() => {
        return getFilteredOptions(element);
    }, [element, dependencyValuesString, getFilteredOptions]);

    // 4. Autocomplete text filter (local UI state only)
    const [filterText, setFilterText] = useState('');

    const appearance = (element.appearance || '').toLowerCase();
    const isAutocomplete = appearance.includes('autocomplete');

    // Filtered list for autocomplete mode
    const visibleOptions = useMemo(() => {
        if (!isAutocomplete || !filterText.trim()) return availableOptions;
        const needle = filterText.trim().toLowerCase();
        return availableOptions.filter(o => {
            const labelStr = String(
                getLabel(o, 'label', language, schemaLanguage) || o.label || ''
            ).toLowerCase();
            const nameStr = String(o.name ?? '').toLowerCase();
            return labelStr.includes(needle) || nameStr.includes(needle);
        });
    }, [availableOptions, filterText, isAutocomplete, language, schemaLanguage]);

    if (availableOptions.length === 0) return null;

    const selectedValue = typeof globalValue === 'string' ? globalValue : null;

    const handleSelect = (optionValue) => {
        const newValue = selectedValue === optionValue ? null : optionValue;
        requestAnimationFrame(() => {
            updateField(element.name, newValue);
        });
    };

    const label = getLabel(element, 'label', language, schemaLanguage);
    const hint = getLabel(element, 'hint', language, schemaLanguage);

    const isSlider =
        element.appearance?.includes('slider') ||
        element.appearance?.includes('slide');

    // Note: 'autocomplete' is NOT in this list — it gets its own branch below
    const isPicker =
        appearance.includes('picker') ||
        appearance.includes('dropdown') ||
        appearance.includes('minimal');

    // --- RENDER HELPERS ---
    const renderLabel = () => label && (
        <View style={styles.labelContainer}>
            {element.required && <Text style={styles.required}>*</Text>}
            <Text style={styles.label}>{label}</Text>
        </View>
    );

    const renderHint = () => hint && <Text style={styles.hint}>{hint}</Text>;
    const renderError = () => fieldError && <Text style={styles.errorText}>{fieldError}</Text>;

    // 1. Slider Appearance
    if (isSlider) {
        const options = availableOptions;
        const currentIndex = selectedValue ? options.findIndex(opt => opt.name === selectedValue) : 0;

        return (
            <View style={styles.container}>
                {renderLabel()}
                {renderHint()}
                <Slider
                    style={styles.slider}
                    minimumValue={0}
                    maximumValue={options.length - 1}
                    step={1}
                    value={currentIndex}
                    onValueChange={(idx) => {
                        const selectedOption = options[Math.round(idx)];
                        if (selectedOption) handleSelect(selectedOption.name);
                    }}
                    minimumTrackTintColor={theme.colors.primary}
                    thumbTintColor={theme.colors.primary}
                />
                <Text style={styles.label}>
                    {selectedValue
                        ? getLabel(options.find(opt => opt.name === selectedValue), 'label', language, schemaLanguage)
                        : ''}
                </Text>
                {renderError()}
            </View>
        );
    }

    // 2. Autocomplete Appearance — search box + filtered radio list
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
                        style={{ borderWidth: 0, paddingVertical: 10, paddingHorizontal: 8 }}
                    />
                </View>
                <View style={[
                    styles.inputBase,
                    fieldError ? styles.inputError : null,
                    { maxHeight: 260, marginTop: 6, paddingVertical: 0 },
                ]}>
                    <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled>
                        {visibleOptions.length === 0 ? (
                            <Text style={[styles.hint, { padding: 8 }]}>
                                No matches for {filterText}
                            </Text>
                        ) : (
                            visibleOptions.map((option, i) => {
                                const selected = selectedValue === option.name;
                                return (
                                    <TouchableOpacity
                                        key={`${option.name || i}`}
                                        style={styles.checkboxContainer}
                                        onPress={() => handleSelect(option.name)}
                                    >
                                        <MaterialIcons
                                            name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
                                            size={22}
                                            color={selected
                                                ? theme.colors.primary
                                                : styles.inputBase?.borderColor || '#ccc'}
                                        />
                                        <Text style={styles.checkboxLabel}>
                                            {getLabel(option, 'label', language, schemaLanguage)}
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

    // 3. Picker / Dropdown / Minimal Appearance
    if (isPicker) {
        return (
            <View style={styles.container}>
                {renderLabel()}
                {renderHint()}
                <View style={[styles.inputBase, styles.pickerContainer, fieldError ? styles.inputError : null]}>
                    <Picker
                        selectedValue={selectedValue}
                        onValueChange={handleSelect}
                        style={styles.picker}
                        mode="dropdown"
                    >
                        <Picker.Item label="Select an option..." value={null} />
                        {availableOptions.map((option) => (
                            <Picker.Item
                                key={option.name}
                                label={getLabel(option, 'label', language, schemaLanguage)}
                                value={option.name}
                            />
                        ))}
                    </Picker>
                </View>
                {renderError()}
            </View>
        );
    }

    // 4. Default Radio Buttons
    return (
        <View style={styles.container}>
            {renderLabel()}
            {renderHint()}
            <View style={[styles.inputBase, fieldError ? styles.inputError : null]}>
                {availableOptions.map((option) => (
                    <TouchableOpacity
                        key={option.name}
                        style={styles.checkboxContainer}
                        onPress={() => handleSelect(option.name)}
                    >
                        <MaterialIcons
                            name={selectedValue === option.name ? 'radio-button-checked' : 'radio-button-unchecked'}
                            size={24}
                            color={selectedValue === option.name ? theme.colors.primary : styles.inputBase?.borderColor || '#ccc'}
                        />
                        <Text style={styles.checkboxLabel}>
                            {getLabel(option, 'label', language, schemaLanguage)}
                        </Text>
                    </TouchableOpacity>
                ))}
            </View>
            {renderError()}
        </View>
    );
};

export default memo(SelectOne);