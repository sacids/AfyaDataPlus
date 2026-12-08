import {
    AntDesign, Entypo, EvilIcons, Feather, FontAwesome, FontAwesome5,
    Fontisto, Foundation,
    Ionicons,
    MaterialCommunityIcons,
    MaterialIcons,
    Octicons, SimpleLineIcons,
} from '@expo/vector-icons';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator, LayoutAnimation, Modal, ScrollView,
    Text, TouchableOpacity, View,
} from 'react-native';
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
// Dynamic form icon — resolves "<family>:<name>" strings such as
// "entypo:clipboard" (the FormDefinition.icon_type default).
// ---------------------------------------------------------------------------
const ICON_FAMILIES = {
    antdesign: AntDesign,
    entypo: Entypo,
    evilicons: EvilIcons,
    feather: Feather,
    fontawesome: FontAwesome,
    'font-awesome': FontAwesome,
    fontawesome5: FontAwesome5,
    'font-awesome-5': FontAwesome5,
    fontisto: Fontisto,
    foundation: Foundation,
    ionicons: Ionicons,
    materialcommunityicons: MaterialCommunityIcons,
    'material-community': MaterialCommunityIcons,
    materialicons: MaterialIcons,
    material: MaterialIcons,
    octicons: Octicons,
    simplelineicons: SimpleLineIcons,
};

const FormIcon = ({ iconString, size = 16, color }) => {
    const raw = iconString || 'entypo:clipboard';
    let family = 'entypo';
    let name = raw;
    if (raw.includes(':')) {
        const [f, n] = raw.split(':');
        family = f;
        name = n;
    }
    const Comp = ICON_FAMILIES[family.toLowerCase()] || Entypo;
    return <Comp name={name} size={size} color={color} />;
};

// ---------------------------------------------------------------------------
// Build ancestor chain for a record: root -> ... -> leaf
// ---------------------------------------------------------------------------
const loadRecordChain = async (leafFormData) => {
    if (!leafFormData) return [];

    const chain = [];
    const visited = new Set();

    let parentUuid = leafFormData.parent_uuid;
    while (parentUuid && !visited.has(parentUuid)) {
        visited.add(parentUuid);
        // Parent can be referenced by uuid or by original_uuid (stable across edits)
        const rows = await select(
            'form_data',
            'uuid = ? OR original_uuid = ?',
            [parentUuid, parentUuid],
        );
        const parent = rows[0];
        if (!parent) break;

        const defRows = await select('form_defn', 'form_id = ?', [parent.form]);
        chain.unshift({ formData: parent, formDefn: defRows[0] || null });

        parentUuid = parent.parent_uuid;
    }

    // Append the leaf itself
    const leafDefRows = await select('form_defn', 'form_id = ?', [leafFormData.form]);
    chain.push({ formData: leafFormData, formDefn: leafDefRows[0] || null });

    return chain;
};

const CurrentDataView = ({ formData }) => {
    const initForm = useFormStore(state => state.initForm);
    const schema = useFormStore(state => state.schema);
    const { user } = useAuthStore.getState();

    const isRelevant = useFormStore(state => state.isRelevant);
    const { t, i18n } = useTranslation();

    const schemaLanguage = useFormStore(state => state.schema?.form_defn?.languages);
    const language = useFormStore(state => state.language);

    const [ready, setReady] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState({});

    // Ancestry navigation
    const [chain, setChain] = useState(null);       // null until first load
    const [chainIndex, setChainIndex] = useState(0);

    // State for Full-Screen Image Zoom Modal
    const [modalVisible, setModalVisible] = useState(false);
    const [selectedImageUri, setSelectedImageUri] = useState(null);

    const theme = useTheme();
    const styles = getStyles(theme);

    // Currently viewed record (breadcrumb-selected, or the prop's record)
    const viewedFormData = chain ? chain[chainIndex]?.formData : formData;
    const viewedFormDefn = chain ? chain[chainIndex]?.formDefn : null;

    const interpolateText = (text) => {
        if (!text) return null;
        return text.replace(/\${(\w+)}/g, (_, varName) => {
            return formData[varName] !== undefined ? formData[varName] : `[${varName}]`;
        });
    };

    // ----------------------------------------------------------------
    // 1. Load ancestor chain whenever the leaf record changes
    // ----------------------------------------------------------------
    useEffect(() => {
        let cancelled = false;
        if (!formData) return;
        (async () => {
            try {
                const built = await loadRecordChain(formData);
                if (cancelled) return;
                if (built.length > 0) {
                    setChain(built);
                    setChainIndex(built.length - 1);
                }
            } catch (e) {
                console.error('loadRecordChain failed:', e);
            }
        })();
        return () => { cancelled = true; };
    }, [formData?.uuid]);

    // ----------------------------------------------------------------
    // 2. Initialize form store for the currently viewed record
    // ----------------------------------------------------------------
    useEffect(() => {
        if (!viewedFormData) return;
        setReady(false);

        (async () => {
            try {
                const schemaData = await select('form_defn', 'form_id = ?', [viewedFormData.form]);

                if (schemaData && schemaData.length > 0) {
                    const parsedSchema = {
                        ...schemaData[0],
                        form_defn: JSON.parse(schemaData[0]?.form_defn),
                    };
                    const existingData = JSON.parse(viewedFormData.form_data);
                    initForm(
                        parsedSchema,
                        existingData,
                        viewedFormData.uuid,
                        viewedFormData.parent_uuid,
                    );
                } else {
                    console.error("No schema found for ID:", viewedFormData.form);
                }
            } catch (error) {
                console.error("Error loading FormDataView:", error);
            } finally {
                if (viewedFormData.id && user?.globalUsername) {
                    const wasSeen = await hasSeen(viewedFormData.id, user.globalUsername);
                    if (!wasSeen) {
                        await updateSeenBy(viewedFormData.id, user.globalUsername);
                    }
                }
                setReady(true);
            }
        })();
    }, [viewedFormData?.uuid]);

    if (!ready || !viewedFormData) return <ActivityIndicator style={{ flex: 1 }} />;

    const parsedFormData = JSON.parse(viewedFormData.form_data || '{}');

    const toggleGroup = (groupId) => {
        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        setExpandedGroups(prev => ({
            ...prev,
            [groupId]: !prev[groupId],
        }));
    };

    const getImageUri = (imageFileName) => {
        if (!imageFileName || !viewedFormData.original_uuid) return null;
        try {
            const documentDir = Paths.document;
            const filePath = `${viewedFormData.original_uuid}/${imageFileName}`;
            const file = new File(documentDir, filePath);
            return file.uri;
        } catch (error) { return null; }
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

    // ----------------------------------------------------------------
    // Breadcrumb
    // ----------------------------------------------------------------
    const renderBreadcrumb = () => {
        if (!chain || chain.length <= 1) return null;
        return (
            <View style={{ marginBottom: 8 }}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ alignItems: 'center', paddingVertical: 4 }}
                >
                    {chain.map((item, i) => {
                        const isCurrent = i === chainIndex;
                        const title = item.formData.title || 'Untitled';
                        return (
                            <View
                                key={item.formData.uuid || i}
                                style={{ flexDirection: 'row', alignItems: 'center' }}
                            >
                                <TouchableOpacity
                                    activeOpacity={0.7}
                                    onPress={() => {
                                        if (isCurrent) return;
                                        setChainIndex(i);
                                    }}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        paddingHorizontal: 10,
                                        paddingVertical: 6,
                                        borderRadius: 16,
                                        backgroundColor: theme.colors.inputBackground,
                                        borderWidth: 1,
                                        borderColor: isCurrent
                                            ? theme.colors.primary
                                            : theme.colors.inputBorder,
                                        maxWidth: 220,
                                    }}
                                >
                                    <FormIcon
                                        iconString={
                                            item.formDefn?.icon_type ||
                                            item.formDefn?.icon
                                        }
                                        size={14}
                                        color={
                                            isCurrent
                                                ? theme.colors.primary
                                                : theme.colors.text
                                        }
                                    />
                                    <View style={{ marginLeft: 6, flexShrink: 1 }}>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                fontSize: 12,
                                                fontWeight: isCurrent ? '700' : '500',
                                                color: isCurrent
                                                    ? theme.colors.primary
                                                    : theme.colors.text,
                                            }}
                                        >
                                            {title}
                                        </Text>
                                        {isCurrent && item.formData.created_by_name && (
                                            <Text
                                                numberOfLines={1}
                                                style={{
                                                    fontSize: 10,
                                                    color: theme.colors.hint,
                                                }}
                                            >
                                                {item.formData.created_by_name}
                                            </Text>
                                        )}
                                    </View>
                                </TouchableOpacity>
                                {i < chain.length - 1 && (
                                    <MaterialIcons
                                        name="chevron-right"
                                        size={16}
                                        color={theme.colors.hint}
                                        style={{ marginHorizontal: 2 }}
                                    />
                                )}
                            </View>
                        );
                    })}
                </ScrollView>
            </View>
        );
    };

    // ----------------------------------------------------------------
    // Meta card
    // ----------------------------------------------------------------
    let page_holder = [];
    let page_meta = (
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
                <Text style={[styles.tiny]}>{viewedFormData.title}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created By: </Text>
                <Text style={styles.tiny}>{viewedFormData.created_by_name}</Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
                <Text style={[styles.tiny, { color: theme.colors.inputBorder }]}>Created On: </Text>
                <Text style={styles.tiny}>{formatTimestamp(viewedFormData?.created_on)}</Text>
            </View>
        </View>
    );

    // --- LOOP 1: PAGES ---
    for (const [pageIndex, page] of Object.entries(schema?.form_defn?.pages || {})) {
        if (!isRelevant(page)) continue;

        let group_holder = [];

        // --- LOOP 2: GROUPS ---
        for (const [groupIndex, fieldGroup] of Object.entries(page.fields)) {
            if (!isRelevant(fieldGroup)) continue;

            let field_holder = [];
            const groupId = `${pageIndex}-${groupIndex}`;
            const isExpanded = !!expandedGroups[groupId];

            let label = '';
            let hint = '';

            // --- LOOP 3: FIELDS ---
            for (const [colName, field] of Object.entries(fieldGroup)) {
                if (field.type === 'calculate') continue;
                if (!isRelevant(field)) continue;

                const value = parsedFormData[field.name];

                label = getLabel(field, 'label', language, schemaLanguage);
                hint = getLabel(field, 'hint', language, schemaLanguage);

                label = interpolateText(label);
                hint = interpolateText(hint);

                let inputContent = null;

                if (field.type === 'geopoint' && value?.latitude) {
                    let geoValue = value && typeof value === 'object' && value.latitude && value.longitude ? value : null;
                    if (!geoValue) continue;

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
                                {geoValue.latitude}, {geoValue.longitude}, {geoValue.accuracy}
                            </Text>
                        </View>
                    );

                } else if (field.type === 'geoshape') {
                    let polygonCoords = [];
                    let bounds = {
                        latitudeDelta: 0.02,
                        longitudeDelta: 0.02,
                        latitude: 0,
                        longitude: 0,
                    };

                    try {
                        polygonCoords = JSON.parse(parsedFormData[field.name] || '[]');
                    } catch (e) {
                        console.log('Error parsing geoshape data:', e);
                        continue;
                    }

                    if (polygonCoords.length > 0) {
                        const latitudes = polygonCoords.map(coord => coord.latitude);
                        const longitudes = polygonCoords.map(coord => coord.longitude);

                        bounds.latitude = (Math.max(...latitudes) + Math.min(...latitudes)) / 2;
                        bounds.longitude = (Math.max(...longitudes) + Math.min(...longitudes)) / 2;
                        bounds.latitudeDelta = (Math.max(...latitudes) - Math.min(...latitudes)) * 1.5;
                        bounds.longitudeDelta = (Math.max(...longitudes) - Math.min(...longitudes)) * 1.5;
                    }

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
                                    style={[{ width: 165, height: 165, borderRadius: 4 }, styles.noLocation]}
                                    contentFit='contain'
                                />
                                <Text style={{ fontSize: 11, color: theme.colors.hint, marginTop: 4 }}>
                                    Tap to enlarge
                                </Text>
                            </TouchableOpacity>
                        );
                    } else {
                        inputContent = (
                            <View key={`${pageIndex}-${groupIndex}-${colName}`} style={{ marginBottom: 15 }}>
                                <Text style={[styles.label, { fontSize: 14 }]}>{field.label}</Text>
                                <View style={[
                                    styles.mapContainer,
                                    {
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        backgroundColor: theme.colors.inputBackground,
                                        padding: 20,
                                    },
                                ]}>
                                    <Ionicons name="image-outline" size={40} color={theme.colors.text} />
                                    <Text style={[styles.textInput, { fontStyle: 'italic', textAlign: 'center', marginTop: 10 }]}>
                                        {!imageFileName ? 'No image captured' : 'Image not available'}
                                    </Text>
                                </View>
                            </View>
                        );
                    }
                } else if (field.type === 'select_multiple') {
                    let value = parsedFormData[field.name];
                    let currentField = field;

                    const selectedItems = value === '' || value === 'NA'
                        ? []
                        : Array.isArray(value)
                            ? value
                            : JSON.parse(value || '[]');

                    let tmp = [];
                    if (currentField['options']) {
                        for (const option in currentField['options']) {
                            if (selectedItems.includes(currentField['options'][option].name)) {
                                tmp.push(
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }} key={option}>
                                        <Ionicons name="chevron-forward-outline" size={14} color={theme.colors.text} />
                                        <Text style={[styles.textInput, { fontSize: 14 }]}>
                                            {getLabel(currentField['options'][option], 'label', language, schemaLanguage)}
                                        </Text>
                                    </View>
                                );
                            }
                        }
                    }
                    inputContent = tmp;
                } else if (field.type === 'select_one') {
                    let value = parsedFormData[field.name];
                    let currentField = field;
                    let displayValue = value;

                    if (currentField['options']) {
                        for (const option in currentField['options']) {
                            if (currentField['options'][option].name === value) {
                                displayValue = currentField['options'][option]['label::Default'] || value;
                                break;
                            }
                        }
                    }
                    inputContent = <Text style={[styles.textInput, { fontSize: 14 }]}>{displayValue}</Text>;
                } else {
                    inputContent = <Text style={[styles.bodyText, { marginTop: 4 }]}>{value || '—'}</Text>;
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
                            <Text style={[styles.tiny, { color: theme.colors.inputBorder, paddingHorizontal: 15, paddingVertical: 6 }]}>
                                Page {parseInt(pageIndex) + 1}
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
                                    name={!isExpanded ? "keyboard-arrow-up" : "keyboard-arrow-down"}
                                    size={24}
                                    color={theme.colors.hint}
                                />
                                <Text style={[styles.label, { flex: 1, marginLeft: 10, fontSize: 15 }]}>
                                    {getLabel(page, 'label', language, schemaLanguage) || `Page ${parseInt(pageIndex) + 1}`}
                                </Text>
                            </TouchableOpacity>

                            {isExpanded && (
                                <View style={{
                                    padding: 16,
                                    backgroundColor: theme.colors.background,
                                    borderLeftWidth: 1,
                                    borderRightWidth: 1,
                                    borderBottomWidth: 1,
                                    borderColor: theme.colors.inputBorder,
                                    borderBottomLeftRadius: 8,
                                    borderBottomRightRadius: 8,
                                }}>
                                    {field_holder}
                                </View>
                            )}
                        </View>
                    </View>
                );
            }
        }

        if (group_holder.length > 0) {
            page_holder.push(
                <View key={pageIndex}>
                    {group_holder}
                </View>
            );
        }
    }

    return (
        <View>
            {renderBreadcrumb()}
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