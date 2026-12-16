import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, LayoutAnimation, Modal, Text, TouchableOpacity, View } from 'react-native';
import ImageViewer from 'react-native-image-zoom-viewer';
import MapView, { Marker, Polygon, PROVIDER_GOOGLE } from 'react-native-maps';

import { getStyles } from '../../constants/styles';
import { useTheme } from '../../context/ThemeContext';
import { getLabel } from '../../lib/form/utils';
import { useAuthStore } from '../../store/authStore';
import { useFormStore } from '../../store/useFormStore';
import { select } from '../../utils/database';
import { hasSeen, updateSeenBy } from '../../utils/services';

// ---------------------------------------------------------------------------
// Safe parsing helpers
// ---------------------------------------------------------------------------

const safeJsonParse = (value, fallback = null, context = 'json') => {
    if (value == null) return fallback;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (trimmed === '') return fallback;
    try {
        return JSON.parse(trimmed);
    } catch (e) {
        console.warn(`[CurrentDataView] Failed to JSON.parse (${context}):`, e, '\nValue:', value);
        return fallback;
    }
};

const parseMultiValue = (value) => {
    if (value === '' || value == null || value === 'NA') return [];
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string') return [];

    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'NA') return [];

    if (trimmed.startsWith('[')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) return parsed;
        } catch (_) {
            // fall through
        }
        const matches = trimmed.match(/'([^']*)'|"([^"]*)"/g);
        if (matches && matches.length > 0) return matches.map((m) => m.slice(1, -1));
    }

    return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
};

const parseGeoshape = (value) => {
    let coords = value;
    if (typeof value === 'string') coords = safeJsonParse(value, null, 'geoshape');
    if (!Array.isArray(coords)) return [];
    return coords
        .map((c) => {
            if (c && typeof c === 'object' && typeof c.latitude === 'number' && typeof c.longitude === 'number') {
                return { latitude: c.latitude, longitude: c.longitude };
            }
            if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
                return { latitude: c[0], longitude: c[1] };
            }
            return null;
        })
        .filter(Boolean);
};

const parseGeopoint = (value) => {
    if (value == null) return null;
    if (typeof value === 'object' && !Array.isArray(value)) {
        if (typeof value.latitude !== 'number' || typeof value.longitude !== 'number') return null;
        return value;
    }
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'NA') return null;
    if (trimmed.startsWith('{')) {
        const geo = safeJsonParse(trimmed, null, 'geopoint');
        if (geo && typeof geo.latitude === 'number' && typeof geo.longitude === 'number') return geo;
        return null;
    }
    const parts = trimmed.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length < 2 || !isFinite(parts[0]) || !isFinite(parts[1])) return null;
    const result = { latitude: parts[0], longitude: parts[1] };
    if (parts.length >= 3 && isFinite(parts[2])) result.altitude = parts[2];
    if (parts.length >= 4 && isFinite(parts[3])) result.accuracy = parts[3];
    return result;
};

/**
 * Determine whether a row is soft-deleted. Supports multiple conventions:
 *   deleted_at (timestamp), deleted_on (timestamp), is_deleted (0/1), status: 'deleted'
 */
const isRowDeleted = (row) => {
    if (!row) return false;
    if (row.deleted_at) return true;
    if (row.deleted_on) return true;
    if (row.is_deleted === 1 || row.is_deleted === true) return true;
    if (typeof row.status === 'string' && row.status.toLowerCase() === 'deleted') return true;
    return false;
};

// ---------------------------------------------------------------------------

const CurrentDataView = ({ formData }) => {
    //console.log('in currentdataview')
    const initForm = useFormStore((state) => state.initForm);
    const schema = useFormStore((state) => state.schema);
    const { user } = useAuthStore.getState();

    const isRelevant = useFormStore((state) => state.isRelevant);
    const { t, i18n } = useTranslation();

    const schemaLanguage = useFormStore((state) => state.schema?.form_defn?.languages);
    const language = useFormStore((state) => state.language);

    const [ready, setReady] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState({});
    const [loadError, setLoadError] = useState(null);
    // Snapshot of the parsed form_data, kept for the "no schema" fallback view
    const [fallbackData, setFallbackData] = useState(null);

    const [modalVisible, setModalVisible] = useState(false);
    const [selectedImageUri, setSelectedImageUri] = useState(null);

    const theme = useTheme();
    const styles = getStyles(theme);

    const deleted = isRowDeleted(formData);

    const interpolateText = (text) => {
        if (!text || typeof text !== 'string') return text ?? null;
        return text.replace(/\${(\w+)}/g, (_, varName) => {
            return formData[varName] !== undefined ? formData[varName] : `[${varName}]`;
        });
    };

    useEffect(() => {
        async function load() {
            //console.log('curdataview', formData?.uuid, formData?.original_uuid, formData?.parent_id);

            // 1. Snapshot form_data immediately, independent of schema loading.
            //    This guarantees we can always render a fallback, even if the
            //    schema lookup fails (deleted forms, purged form_defn, etc.).
            const snapshot = safeJsonParse(formData?.form_data, {}, 'form_data');
            setFallbackData(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {});

            try {
                if (!formData?.form) {
                    // No form FK at all — nothing to look up. Render fallback.
                    setLoadError('No form definition linked to this record.');
                    return;
                }

                const schemaData = await select('form_defn', 'form_id = ?', [formData.form]);

                if (!schemaData || schemaData.length === 0) {
                    setLoadError('No form definition found.');
                    return;
                }

                const parsedDefn = safeJsonParse(schemaData[0]?.form_defn, null, 'form_defn');
                if (!parsedDefn) {
                    setLoadError('Unable to parse form definition.');
                    return;
                }

                const parsedSchema = { ...schemaData[0], form_defn: parsedDefn };
                initForm(parsedSchema, snapshot, formData.uuid, formData.parent_id);
            } catch (error) {
                console.error('Error loading FormDataView:', error);
                setLoadError('Failed to load form definition.');
            } finally {
                // Always run markAsSeen even if schema load failed.
                if (formData?.id && user?.globalUsername) {
                    try {
                        const wasSeen = await hasSeen(formData.id, user.globalUsername);
                        if (!wasSeen) {
                            await updateSeenBy(formData.id, user.globalUsername);
                        }
                    } catch (e) {
                        console.warn('[CurrentDataView] markAsSeen failed:', e);
                    }
                }
                setReady(true);
            }
        }

        if (formData) {
            load();
        } else {
            // No data at all — don't hang on a spinner.
            setReady(true);
        }
    }, [formData]);

    if (!ready) return <ActivityIndicator style={{ flex: 1 }} />;

    // Defensive parse (also used by fallback view)
    const parsedFormData = (() => {
        const parsed = safeJsonParse(formData?.form_data, {}, 'form_data');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    })();

    const toggleGroup = (groupId) => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
    };

    const getImageUri = (imageFileName) => {
        if (!imageFileName || !formData?.original_uuid) return null;
        try {
            const documentDir = Paths.document;
            const filePath = `${formData.original_uuid}/${imageFileName}`;
            const file = new File(documentDir, filePath);
            return file.uri;
        } catch (error) {
            console.warn('[CurrentDataView] getImageUri failed:', error);
            return null;
        }
    };

    const shortDateFormatter = new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
    });

    const formatTimestamp = (dateValue) => {
        if (!dateValue) return 'N/A';
        const parsed = new Date(dateValue);
        return isNaN(parsed.getTime()) ? 'N/A' : shortDateFormatter.format(parsed);
    };

    const openImageModal = (uri) => {
        setSelectedImageUri(uri);
        setModalVisible(true);
    };

    // -----------------------------------------------------------------------
    // Deleted banner — shown above the metadata card for soft-deleted rows.
    // -----------------------------------------------------------------------
    const deletedBanner = deleted ? (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: 'rgba(220, 38, 38, 0.12)',
                borderColor: 'rgba(220, 38, 38, 0.45)',
                borderWidth: 1,
                borderRadius: 10,
                paddingHorizontal: 12,
                paddingVertical: 10,
                marginBottom: 8,
                gap: 8,
            }}
        >
            <Ionicons name="trash-outline" size={18} color="#DC2626" />
            <Text style={{ color: '#DC2626', fontWeight: '700', fontSize: 13, flex: 1 }}>
                This record is marked as DELETED
                {formData?.deleted_at ? ` — ${formatTimestamp(formData.deleted_at)}` : ''}
            </Text>
        </View>
    ) : null;

    // -----------------------------------------------------------------------
    // Fallback renderer when there's no schema but we DO have form_data.
    // Renders a flat key/value list so the user still sees the record.
    // -----------------------------------------------------------------------
    const renderFallback = () => {
        const data = fallbackData || parsedFormData || {};
        const entries = Object.entries(data).filter(
            ([, v]) => v !== undefined && v !== null && v !== ''
        );

        if (entries.length === 0) {
            return (
                <View style={{ padding: 16 }}>
                    <Text style={[styles.bodyText, { color: theme.colors.text, fontStyle: 'italic' }]}>
                        {loadError || 'No data available for this record.'}
                    </Text>
                </View>
            );
        }

        return (
            <View style={{ padding: 12 }}>
                <View
                    style={[
                        styles.card,
                        {
                            backgroundColor: theme.colors.inputBackground,
                            borderColor: theme.colors.inputBorder,
                            borderWidth: 1,
                            borderRadius: 10,
                            padding: 12,
                            marginBottom: 8,
                        },
                    ]}
                >
                    <Text style={[styles.tiny, { fontWeight: '700', marginBottom: 6 }]}>
                        Form definition unavailable — showing raw values
                    </Text>
                    {entries.map(([key, value]) => (
                        <View key={key} style={{ flexDirection: 'row', marginBottom: 6 }}>
                            <Text
                                style={[
                                    styles.tiny,
                                    { color: theme.colors.inputBorder, minWidth: 110 },
                                ]}
                            >
                                {key}:
                            </Text>
                            <Text style={[styles.tiny, { flex: 1 }]} numberOfLines={4}>
                                {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                            </Text>
                        </View>
                    ))}
                </View>
            </View>
        );
    };

    // -----------------------------------------------------------------------
    // Metadata card (shared between full and fallback views)
    // -----------------------------------------------------------------------
    const page_meta = (
        <View
            style={[
                styles.card,
                {
                    backgroundColor: theme.colors.inputBackground,
                    borderColor: theme.colors.inputBorder,
                    borderWidth: 1,
                    marginBottom: 0,
                    borderRadius: 10,
                },
            ]}
        >
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Title: </Text>
                <Text style={[styles.tiny]}>{formData?.title}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created By: </Text>
                <Text style={styles.tiny}>{formData?.created_by_name}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created On: </Text>
                <Text style={styles.tiny}>{formatTimestamp(formData?.created_on)}</Text>
            </View>
        </View>
    );

    // -----------------------------------------------------------------------
    // If we have no schema, don't hang — render the fallback with metadata.
    // -----------------------------------------------------------------------
    if (!schema || !schema?.form_defn) {
        return (
            <View>
                {deletedBanner}
                {page_meta}
                {renderFallback()}
            </View>
        );
    }

    // -----------------------------------------------------------------------
    // Full schema-driven render (existing logic unchanged)
    // -----------------------------------------------------------------------
    const page_holder = [];

    for (const [pageIndex, page] of Object.entries(schema.form_defn.pages || {})) {
        if (!isRelevant(page)) continue;

        const group_holder = [];

        for (const [groupIndex, fieldGroup] of Object.entries(page.fields || {})) {
            if (!isRelevant(fieldGroup)) continue;

            const field_holder = [];
            const groupId = `${pageIndex}-${groupIndex}`;
            const isExpanded = !!expandedGroups[groupId];

            let label = '';
            let hint = '';

            for (const [colName, field] of Object.entries(fieldGroup)) {
                if (field.type === 'calculate') continue;
                if (!isRelevant(field)) continue;

                const value = parsedFormData[field.name];

                label = interpolateText(getLabel(field, 'label', language, schemaLanguage));
                hint = interpolateText(getLabel(field, 'hint', language, schemaLanguage));

                let inputContent = null;

                if (field.type === 'geopoint') {
                    const geoValue = parseGeopoint(value);
                    if (!geoValue) {
                        inputContent = (
                            <Text style={[styles.bodyText, { marginTop: 4, fontStyle: 'italic' }]}>
                                Invalid or missing location data
                            </Text>
                        );
                    } else {
                        inputContent = (
                            <View style={styles.mapContainer}>
                                <MapView
                                    style={styles.map}
                                    liteMode={true}
                                    region={{
                                        latitude: geoValue.latitude,
                                        longitude: geoValue.longitude,
                                        latitudeDelta: 0.01,
                                        longitudeDelta: 0.01,
                                    }}
                                    scrollEnabled={true}
                                    zoomEnabled={true}
                                >
                                    <Marker coordinate={geoValue} />
                                </MapView>
                                <Text style={styles.locationText}>
                                    {geoValue.latitude}, {geoValue.longitude}
                                    {geoValue.accuracy != null ? `, ${geoValue.accuracy}` : ''}
                                </Text>
                            </View>
                        );
                    }
                } else if (field.type === 'geoshape') {
                    const polygonCoords = parseGeoshape(value);
                    if (polygonCoords.length === 0) {
                        inputContent = (
                            <Text style={[styles.bodyText, { marginTop: 4, fontStyle: 'italic' }]}>
                                Invalid or missing shape data
                            </Text>
                        );
                    } else {
                        const latitudes = polygonCoords.map((c) => c.latitude);
                        const longitudes = polygonCoords.map((c) => c.longitude);
                        const bounds = {
                            latitude: (Math.max(...latitudes) + Math.min(...latitudes)) / 2,
                            longitude: (Math.max(...longitudes) + Math.min(...longitudes)) / 2,
                            latitudeDelta: Math.max(0.02, (Math.max(...latitudes) - Math.min(...latitudes)) * 1.5),
                            longitudeDelta: Math.max(0.02, (Math.max(...longitudes) - Math.min(...longitudes)) * 1.5),
                        };
                        inputContent = (
                            <View style={[styles.mapContainer]}>
                                <MapView
                                    provider={PROVIDER_GOOGLE}
                                    style={{ flex: 1 }}
                                    initialRegion={bounds}
                                    region={bounds}
                                    showsMyLocationButton={true}
                                    zoomEnabled={true}
                                    scrollEnabled={false}
                                    showsCompass={true}
                                    showsScale={true}
                                    zoomControlEnabled={true}
                                    showsUserLocation={true}
                                >
                                    <Polygon
                                        coordinates={polygonCoords}
                                        strokeWidth={2}
                                        strokeColor="#FF0000"
                                        fillColor="rgba(255,0,0,0.2)"
                                    />
                                </MapView>
                            </View>
                        );
                    }
                } else if (field.type === 'image') {
                    const imageFileName = parsedFormData[field.name];
                    const imageUri = getImageUri(imageFileName);
                    if (imageUri) {
                        inputContent = (
                            <TouchableOpacity
                                activeOpacity={0.8}
                                onPress={() => openImageModal(imageUri)}
                                style={[
                                    styles.mapContainer,
                                    {
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: theme.colors.inputBackground,
                                    },
                                ]}
                            >
                                <Image
                                    source={{ uri: imageUri }}
                                    style={[
                                        { width: 165, height: 165, borderRadius: 4 },
                                        styles.noLocation,
                                    ]}
                                    contentFit="contain"
                                />
                                <Text style={{ fontSize: 11, color: theme.colors.hint, marginTop: 4 }}>
                                    Tap to enlarge
                                </Text>
                            </TouchableOpacity>
                        );
                    } else {
                        inputContent = (
                            <View
                                style={[
                                    styles.mapContainer,
                                    {
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: theme.colors.inputBackground,
                                        padding: 20,
                                    },
                                ]}
                            >
                                <Ionicons name="image-outline" size={40} color={theme.colors.text} />
                                <Text
                                    style={[
                                        styles.textInput,
                                        { fontStyle: 'italic', textAlign: 'center', marginTop: 10 },
                                    ]}
                                >
                                    {!imageFileName ? 'No image captured' : 'Image not available'}
                                </Text>
                            </View>
                        );
                    }
                } else if (field.type === 'select_multiple') {
                    const selectedItems = parseMultiValue(value);
                    const tmp = [];
                    if (field.options) {
                        for (const option in field.options) {
                            if (selectedItems.includes(field.options[option].name)) {
                                tmp.push(
                                    <View
                                        style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}
                                        key={option}
                                    >
                                        <Ionicons
                                            name="chevron-forward-outline"
                                            size={14}
                                            color={theme.colors.text}
                                        />
                                        <Text style={[styles.textInput, { fontSize: 14 }]}>
                                            {getLabel(field.options[option], 'label', language, schemaLanguage)}
                                        </Text>
                                    </View>
                                );
                            }
                        }
                    }
                    inputContent =
                        tmp.length > 0 ? tmp : (
                            <Text style={[styles.bodyText, { marginTop: 4, fontStyle: 'italic' }]}>
                                No selection
                            </Text>
                        );
                } else if (field.type === 'select_one') {
                    let displayValue = value;
                    if (field.options) {
                        for (const option in field.options) {
                            if (field.options[option].name === value) {
                                displayValue = getLabel(field.options[option], 'label', language, schemaLanguage) || value;
                                break;
                            }
                        }
                    }
                    inputContent = (
                        <Text style={[styles.textInput, { fontSize: 14 }]}>
                            {displayValue || '—'}
                        </Text>
                    );
                } else {
                    inputContent = (
                        <Text style={[styles.bodyText, { marginTop: 4 }]}>{value || '—'}</Text>
                    );
                }

                field_holder.push(
                    <View key={`${groupId}-${colName}`} style={{ marginBottom: 20 }}>
                        <Text style={[styles.tiny, { textTransform: 'uppercase', fontWeight: 'bold' }]}>
                            {label}
                        </Text>
                        {inputContent}
                    </View>
                );
            }

            if (field_holder.length > 0) {
                group_holder.push(
                    <View key={groupId}>
                        <View
                            key={groupId + '_sep'}
                            style={{
                                borderLeftWidth: 1,
                                borderColor: theme.colors.inputBorder,
                                marginLeft: 20,
                            }}
                        >
                            <Text
                                style={[
                                    styles.tiny,
                                    {
                                        color: theme.colors.inputBorder,
                                        paddingHorizontal: 15,
                                        paddingVertical: 6,
                                    },
                                ]}
                            >
                                Page {parseInt(pageIndex, 10) + 1}
                            </Text>
                        </View>
                        <View>
                            <TouchableOpacity
                                onPress={() => toggleGroup(groupId)}
                                activeOpacity={0.7}
                                style={[
                                    styles.card,
                                    {
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        backgroundColor: theme.colors.inputBackground,
                                        borderColor: theme.colors.inputBorder,
                                        borderWidth: 1,
                                        marginBottom: 0,
                                        borderBottomLeftRadius: isExpanded ? 0 : 10,
                                        borderBottomRightRadius: isExpanded ? 0 : 10,
                                    },
                                ]}
                            >
                                <MaterialIcons
                                    name={!isExpanded ? 'keyboard-arrow-up' : 'keyboard-arrow-down'}
                                    size={24}
                                    color={theme.colors.hint}
                                />
                                <Text
                                    style={[
                                        styles.label,
                                        { flex: 1, marginLeft: 10, fontSize: 15 },
                                    ]}
                                >
                                    {getLabel(page, 'label', language, schemaLanguage) ||
                                        `Page ${parseInt(pageIndex, 10) + 1}`}
                                </Text>
                            </TouchableOpacity>

                            {isExpanded && (
                                <View
                                    style={{
                                        padding: 16,
                                        backgroundColor: theme.colors.background,
                                        borderLeftWidth: 1,
                                        borderRightWidth: 1,
                                        borderBottomWidth: 1,
                                        borderColor: theme.colors.inputBorder,
                                        borderBottomLeftRadius: 8,
                                        borderBottomRightRadius: 8,
                                    }}
                                >
                                    {field_holder}
                                </View>
                            )}
                        </View>
                    </View>
                );
            }
        }

        if (group_holder.length > 0) {
            page_holder.push(<View key={pageIndex}>{group_holder}</View>);
        }
    }

    return (
        <View>
            {deletedBanner}
            {page_meta}
            {page_holder}

            <Modal
                visible={modalVisible}
                transparent={true}
                onRequestClose={() => setModalVisible(false)}
            >
                {selectedImageUri && (
                    <ImageViewer
                        imageUrls={[{ url: selectedImageUri }]}
                        enableSwipeDown={true}
                        onCancel={() => setModalVisible(false)}
                        renderIndicator={() => null}
                        renderHeader={() => (
                            <TouchableOpacity
                                style={{
                                    position: 'absolute',
                                    top: 40,
                                    right: 20,
                                    zIndex: 9999,
                                    backgroundColor: 'rgba(0,0,0,0.6)',
                                    borderRadius: 20,
                                    padding: 8,
                                }}
                                onPress={() => setModalVisible(false)}
                            >
                                <Ionicons name="close" size={28} color="#FFFFFF" />
                            </TouchableOpacity>
                        )}
                    />
                )}
            </Modal>
        </View>
    );
};

export default CurrentDataView;