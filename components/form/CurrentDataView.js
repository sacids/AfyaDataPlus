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

/**
 * Safely parse a JSON string. Returns `fallback` on any failure.
 * Logs the failure (with context tag) but never throws.
 */
const safeJsonParse = (value, fallback = null, context = 'json') => {
    if (value == null) return fallback;
    if (typeof value !== 'string') {
        // Already an object/array (e.g. came from a JSON column)
        return value;
    }
    const trimmed = value.trim();
    if (trimmed === '') return fallback;
    try {
        return JSON.parse(trimmed);
    } catch (e) {
        console.warn(`[CurrentDataView] Failed to JSON.parse (${context}):`, e, '\nValue:', value);
        return fallback;
    }
};

/**
 * Normalize a `select_multiple` value into an array of option names.
 *
 * Handles:
 *  - Real arrays                         → ['a','b']
 *  - Proper JSON string                  → '["a","b"]'
 *  - Python repr string                  → "['a', 'b']"
 *  - Comma-separated string              → 'a, b'
 *  - Single bare value                   → 'a'
 *  - Empty / null / 'NA' / whitespace    → []
 */
const parseMultiValue = (value) => {
    if (value === '' || value == null || value === 'NA') return [];
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string') return [];

    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'NA') return [];

    // 1) Looks like an array literal — try JSON first
    if (trimmed.startsWith('[')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) return parsed;
        } catch (_) {
            // 2) Fall through to Python-repr handling
        }

        // Python-style repr: ['a', 'b'] or ["a", "b"]
        const matches = trimmed.match(/'([^']*)'|"([^"]*)"/g);
        if (matches && matches.length > 0) {
            return matches.map((m) => m.slice(1, -1));
        }
    }

    // 3) Comma-separated fallback: "a, b"
    return trimmed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
};

/**
 * Normalize a `geoshape` value into an array of { latitude, longitude }.
 * Returns [] if invalid. Never throws.
 */
const parseGeoshape = (value) => {
    let coords = value;

    if (typeof value === 'string') {
        coords = safeJsonParse(value, null, 'geoshape');
    }

    if (!Array.isArray(coords)) return [];

    return coords
        .map((c) => {
            if (c && typeof c === 'object' && typeof c.latitude === 'number' && typeof c.longitude === 'number') {
                return { latitude: c.latitude, longitude: c.longitude };
            }
            // Handle array-style [lat, lng] tuples if they ever appear
            if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
                return { latitude: c[0], longitude: c[1] };
            }
            return null;
        })
        .filter(Boolean);
};

/**
 * Normalize a `geopoint` value into { latitude, longitude, accuracy? } or null.
 */
const parseGeopoint1 = (value) => {
    let geo = value;

    if (typeof value === 'string') {
        geo = safeJsonParse(value, null, 'geopoint');
    }

    if (!geo || typeof geo !== 'object') return null;
    if (typeof geo.latitude !== 'number' || typeof geo.longitude !== 'number') return null;

    return geo;
};

/**
 * Normalize a `geopoint` value into { latitude, longitude, altitude?, accuracy? } or null.
 * Handles:
 *  - JSON:   '{"latitude":-6.67,"longitude":39.15}'
 *  - Object: { latitude, longitude, ... }
 *  - Space-separated: 'lat lng [alt] [accuracy]'  (ODK/Enketo standard)
 *  - Comma-separated: 'lat,lng[,alt[,accuracy]]'
 */
const parseGeopoint = (value) => {
    if (value == null) return null;

    // Already an object
    if (typeof value === 'object' && !Array.isArray(value)) {
        if (typeof value.latitude !== 'number' || typeof value.longitude !== 'number') return null;
        return value;
    }

    if (typeof value !== 'string') return null;

    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'NA') return null;

    // 1) JSON object string
    if (trimmed.startsWith('{')) {
        const geo = safeJsonParse(trimmed, null, 'geopoint');
        if (geo && typeof geo.latitude === 'number' && typeof geo.longitude === 'number') {
            return geo;
        }
        return null;
    }

    // 2) Space- or comma-separated: "lat lng [alt] [acc]"
    const parts = trimmed.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length < 2 || !isFinite(parts[0]) || !isFinite(parts[1])) return null;

    const result = { latitude: parts[0], longitude: parts[1] };
    if (parts.length >= 3 && isFinite(parts[2])) result.altitude = parts[2];
    if (parts.length >= 4 && isFinite(parts[3])) result.accuracy = parts[3];
    return result;
};

// ---------------------------------------------------------------------------

const CurrentDataView = ({ formData }) => {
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

    // State for Full-Screen Image Zoom Modal
    const [modalVisible, setModalVisible] = useState(false);
    const [selectedImageUri, setSelectedImageUri] = useState(null);

    const theme = useTheme();
    const styles = getStyles(theme);

    const interpolateText = (text) => {
        if (!text || typeof text !== 'string') return text ?? null;
        return text.replace(/\${(\w+)}/g, (_, varName) => {
            return formData[varName] !== undefined ? formData[varName] : `[${varName}]`;
        });
    };

    useEffect(() => {
        async function load() {
            try {
                const schemaData = await select('form_defn', 'form_id = ?', [formData.form]);

                if (schemaData && schemaData.length > 0) {
                    const parsedDefn = safeJsonParse(schemaData[0]?.form_defn, null, 'form_defn');

                    if (!parsedDefn) {
                        setLoadError('Unable to parse form definition.');
                        return;
                    }

                    const parsedSchema = {
                        ...schemaData[0],
                        form_defn: parsedDefn,
                    };

                    const existingData = safeJsonParse(formData.form_data, {}, 'form_data');
                    //console.log('existing data', JSON.stringify(formData, null, 4))
                    initForm(parsedSchema, existingData, formData.uuid, formData.parent_id);
                } else {
                    console.error('No schema found for ID:', formData.form);
                    setLoadError('No form definition found.');
                }
            } catch (error) {
                console.error('Error loading FormDataView:', error);
                setLoadError('Failed to load form data.');
            } finally {
                markAsSeen();
                setReady(true);
            }
        }

        const markAsSeen = async () => {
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
        };

        if (formData) {
            load();
        }
    }, [formData]);

    if (!ready) return <ActivityIndicator style={{ flex: 1 }} />;

    if (loadError) {
        return (
            <View style={{ padding: 16 }}>
                <Text style={[styles.bodyText, { color: theme.colors.text }]}>{loadError}</Text>
            </View>
        );
    }

    // Defensive: form_data might be malformed; never crash the screen
    const parsedFormData = (() => {
        const parsed = safeJsonParse(formData?.form_data, {}, 'form_data');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    })();

    const toggleGroup = (groupId) => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setExpandedGroups((prev) => ({
            ...prev,
            [groupId]: !prev[groupId],
        }));
    };

    const getImageUri = (imageFileName) => {
        if (!imageFileName || !formData.original_uuid) return null;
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

    const page_holder = [];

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
                <Text style={[styles.tiny]}>{formData.title}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created By: </Text>
                <Text style={styles.tiny}>{formData.created_by_name}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created On: </Text>
                <Text style={styles.tiny}>{formatTimestamp(formData?.created_on)}</Text>
            </View>
        </View>
    );

    // --- LOOP 1: PAGES ---
    for (const [pageIndex, page] of Object.entries(schema?.form_defn?.pages || {})) {
        if (!isRelevant(page)) continue;

        const group_holder = [];

        // --- LOOP 2: GROUPS ---
        for (const [groupIndex, fieldGroup] of Object.entries(page.fields || {})) {
            if (!isRelevant(fieldGroup)) continue;

            const field_holder = [];
            const groupId = `${pageIndex}-${groupIndex}`;
            const isExpanded = !!expandedGroups[groupId];

            let label = '';
            let hint = '';

            // --- LOOP 3: FIELDS ---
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
                            latitudeDelta: Math.max(
                                0.02,
                                (Math.max(...latitudes) - Math.min(...latitudes)) * 1.5
                            ),
                            longitudeDelta: Math.max(
                                0.02,
                                (Math.max(...longitudes) - Math.min(...longitudes)) * 1.5
                            ),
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
                                            {getLabel(
                                                field.options[option],
                                                'label',
                                                language,
                                                schemaLanguage
                                            )}
                                        </Text>
                                    </View>
                                );
                            }
                        }
                    }

                    inputContent =
                        tmp.length > 0 ? (
                            tmp
                        ) : (
                            <Text style={[styles.bodyText, { marginTop: 4, fontStyle: 'italic' }]}>
                                No selection
                            </Text>
                        );
                } else if (field.type === 'select_one') {
                    let displayValue = value;

                    if (field.options) {
                        for (const option in field.options) {
                            if (field.options[option].name === value) {
                                displayValue =
                                    getLabel(
                                        field.options[option],
                                        'label',
                                        language,
                                        schemaLanguage
                                    ) || value;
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
            {page_meta}
            {page_holder}

            {/* FULLSCREEN IMAGE MODAL WITH PINCH-TO-ZOOM */}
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