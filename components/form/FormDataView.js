import { Ionicons, MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, TouchableWithoutFeedback, View } from 'react-native';
import { FormIcons } from '../../components/layout/FormIcons';
import { getStyles } from '../../constants/styles';
import { useTheme } from '../../context/ThemeContext';
import useProjectStore from '../../store/projectStore';
import { useFormStore } from '../../store/useFormStore';
import { select } from '../../utils/database';
import { hasSeen, updateSeenBy } from '../../utils/services';
import { AppHeader } from '../layout/AppHeader';

import { useAuthStore } from '../../store/authStore';
import CurrentDataView from './CurrentDataView';

const safeJsonParse = (value, fallback = null, ctx = 'FormDataView') => {
    if (value == null) return fallback;
    if (typeof value !== 'string') return value;
    const t = value.trim();
    if (t === '') return fallback;
    try { return JSON.parse(t); } catch (e) {
        console.warn(`[${ctx}] JSON.parse failed:`, e, '\nValue:', value);
        return fallback;
    }
};

const isRowDeleted = (row) => {
    if (!row) return false;
    if (row.deleted_at) return true;
    if (row.deleted_on) return true;
    if (row.is_deleted === 1 || row.is_deleted === true) return true;
    if (typeof row.status === 'string' && row.status.toLowerCase() === 'deleted') return true;
    if (row.deleted === 1 || row.deleted === true) return true;
    return false;
};

const FormDataView = ({ formData }) => {
    const initForm = useFormStore(state => state.initForm);
    const schema = useFormStore(state => state.schema);
    const { user } = useAuthStore.getState();

    const currentProject = useProjectStore(state => state.currentProject);
    const currentData = useProjectStore(state => state.currentData);
    const setCurrentData = useProjectStore(state => state.setCurrentData);
    const userData = useProjectStore(state => state.userData);
    const currentFormChildren = useProjectStore(state => state.currentFormChildren);

    const isRelevant = useFormStore(state => state.isRelevant);
    const { t, i18n } = useTranslation();

    const schemaLanguage = useFormStore(state => state.schema?.form_defn?.languages);
    const language = useFormStore(state => state.language);
    const setLanguage = useFormStore(state => state.setLanguage);

    const [ready, setReady] = useState(false);
    const [loadError, setLoadError] = useState(null);
    const [breadCrumb, setBreadCrumb] = useState([]);

    const [expandedGroups, setExpandedGroups] = useState({});
    const [menuVisible, setMenuVisible] = useState(false);

    const [workflowModalVisible, setWorkflowModalVisible] = useState(false);
    const [workflowRuntime, setWorkflowRuntime] = useState(null);
    const [availableWorkflowActions, setAvailableWorkflowActions] = useState([]);
    const [workflowLogs, setWorkflowLogs] = useState([]);
    const [formChildrenData, setFormChildrenData] = useState([]);

    const theme = useTheme();
    const styles = getStyles(theme);

    const deleted = isRowDeleted(formData);

    const handleOutsidePress = () => {
        if (menuVisible) setMenuVisible(false);
    };

    const showMenu = useMemo(() => [
        { icon: 'more-vert', onPress: () => setMenuVisible(true) },
    ], []);

    const hexToRgba = (hex, alpha = 0.12) => {
        if (!hex || typeof hex !== 'string') return `rgba(0,0,0,${alpha})`;
        let h = hex.replace('#', '');
        if (h.length === 3) h = h.split('').map(c => c + c).join('');
        if (h.length !== 6) return hex;
        const r = parseInt(h.slice(0, 2), 16);
        const g = parseInt(h.slice(2, 4), 16);
        const b = parseInt(h.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };

    async function getFormDataBreadcrumbs(formDataItem) {
        if (!formDataItem || typeof formDataItem !== 'object') return [];

        const breadcrumbs = [];

        // --- FIRST CRUMB: the current record itself ---
        // We always want this so a deleted record shows a "Deleted" chip on
        // the top breadcrumb, even when it has no ancestors.
        try {
            const selfDefn = await select(
                'form_defn',
                'form_id = ?',
                [formDataItem.form],
                'title, short_title, form_id, icon',
            );

            breadcrumbs.push({
                data_title: formDataItem?.title || '',
                defn_title:
                    selfDefn[0]?.title ||
                    selfDefn[0]?.short_title ||
                    formDataItem?.form ||
                    '',
                defn_icon: selfDefn[0]?.icon || 'entypo:clipboard',
                data_id: formDataItem?.uuid || formDataItem?.original_uuid,
                form_id: formDataItem?.form,
                data: formDataItem,
                is_current: true,
                is_deleted: isRowDeleted(formDataItem),
            });
        } catch (err) {
            console.warn('[FormDataView] self breadcrumb failed:', err);
        }

        // --- ANCESTOR CRUMBS: walk up via parent_id ---
        let currentItem = formDataItem;
        let visited = new Set();

        while (currentItem && currentItem.parent_id) {
            if (visited.has(currentItem.parent_id)) {
                console.log('Circular reference detected, breaking loop');
                break;
            }
            visited.add(currentItem.parent_id);

            try {
                // includeDeleted=true so a deleted ancestor still shows up in
                // the chain (with its own "Deleted" chip, if applicable).
                const parentData = await select(
                    'form_data',
                    'uuid = ? OR original_uuid = ?',
                    [currentItem.parent_id, currentItem.parent_id],
                    '*',
                    false,
                    true,
                );

                if (!parentData || parentData.length === 0) break;
                const parent = parentData[0];

                const formDefn = await select(
                    'form_defn',
                    'form_id = ?',
                    [parent.form],
                    'title, short_title, form_id, icon',
                );

                breadcrumbs.push({
                    data_title: parent?.title || '',
                    defn_title:
                        formDefn[0]?.title ||
                        formDefn[0]?.short_title ||
                        parent?.form ||
                        '',
                    defn_icon: formDefn[0]?.icon || 'entypo:clipboard',
                    data_id: parent?.uuid || parent?.original_uuid,
                    form_id: parent?.form,
                    data: parent,
                    is_current: false,
                    is_deleted: isRowDeleted(parent),
                });

                currentItem = parent;
            } catch (error) {
                console.error('Error fetching parent breadcrumb:', error);
                break;
            }
        }

        // Top-down order: ancestors first, then the record itself last.
        const orderedBreadcrumbs = breadcrumbs.reverse();
        setBreadCrumb(orderedBreadcrumbs);
        return orderedBreadcrumbs;
    }

    useEffect(() => {
        let cancelled = false;
        setReady(false);
        setLoadError(null);

        async function load() {
            try {
                if (!formData?.form) {
                    throw new Error('Record has no form reference');
                }

                const schemaData = await select('form_defn', 'form_id = ?', [formData.form]);

                if (!schemaData || schemaData.length === 0) {
                    throw new Error('Form definition not found for this record');
                }

                const parsedDefn = safeJsonParse(schemaData[0].form_defn, null, 'form_defn');
                if (!parsedDefn) {
                    throw new Error('Form definition could not be parsed');
                }

                const parsedSchema = { ...schemaData[0], form_defn: parsedDefn };
                const existingData = safeJsonParse(formData.form_data, {}, 'form_data');

                initForm(parsedSchema, existingData || {}, formData.original_uuid, formData.parent_id);
                await getFormDataBreadcrumbs(formData);

                const workflowEnabled = parsedSchema?.form_defn?.workflow?.enabled;

                if (workflowEnabled) {
                    const workflowData = await select(
                        'tb_form_data_workflow',
                        'form_data_uuid = ?',
                        [formData.original_uuid],
                    );

                    if (workflowData?.length > 0) {
                        if (cancelled) return;
                        setWorkflowRuntime(workflowData[0]);

                        const currentState = workflowData[0].workflow_state;
                        const transitions = parsedSchema.form_defn.workflow.transitions || [];
                        const userGroups = userData?.groups || [];
                        const allowedActions = transitions.filter(transition => {
                            if (!transition.from.includes(currentState)) return false;
                            if (transition.groups && transition.groups.length > 0) {
                                const hasGroup = transition.groups.some(g => userGroups.includes(g));
                                if (!hasGroup) return false;
                            }
                            return true;
                        });
                        setAvailableWorkflowActions(allowedActions);
                    }
                }

                if (currentFormChildren && currentFormChildren.trim().length > 0) {
                    const childCodes = currentFormChildren.split(',').filter(code => code.trim() !== '');
                    const formChildren = await select(
                        'form_defn',
                        'code IN (' + childCodes.map(() => '?').join(',') + ')',
                        childCodes,
                        'id, title, short_title, code',
                    );
                    setFormChildrenData(formChildren || []);
                } else {
                    setFormChildrenData([]);
                }
            } catch (error) {
                console.error('Error loading FormDataView:', error);
                if (!cancelled) setLoadError(error.message || 'Unable to load record');
            } finally {
                if (!cancelled) {
                    markAsSeen();
                    setReady(true);
                }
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
                    console.warn('[FormDataView] markAsSeen failed:', e);
                }
            }
        };

        if (formData) {
            load();
        } else {
            setReady(true);
        }

        return () => { cancelled = true; };
    }, [formData]);

    if (!ready) return <ActivityIndicator style={{ flex: 1 }} />;

    const hasSchema = !!(schema && schema.form_defn);

    // ---- Breadcrumb UI ----
    // For a deleted record we want the FIRST crumb to clearly say "Deleted".
    // We render crumbs in order (ancestors -> ... -> self), and any crumb whose
    // `is_deleted` is true gets a red "Deleted" chip next to its title.
    const renderBreadcrumb = (crumb, index) => {
        const isFirst = index === 0;
        const isCurrent = !!crumb.is_current;
        const crumbDeleted = !!crumb.is_deleted;

        return (
            <TouchableOpacity
                key={crumb.data_id || index}
                activeOpacity={0.7}
                disabled={isCurrent}
                onPress={() => {
                    if (isCurrent) return;
                    setCurrentData(crumb.data);
                    router.push({
                        pathname: '/Main/',
                        params: { fdata_id: String(crumb.data.id) },
                    });
                }}
                style={[
                    styles.card,
                    {
                        backgroundColor: crumbDeleted
                            ? 'rgba(220, 38, 38, 0.12)'
                            : hexToRgba(theme.colors.primary, 0.12),
                        borderColor: crumbDeleted
                            ? 'rgba(220, 38, 38, 0.45)'
                            : hexToRgba(theme.colors.primary, 0.35),
                        borderWidth: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 10,
                        paddingHorizontal: 12,
                        gap: 10,
                    },
                ]}
            >
                <FormIcons
                    iconName={crumb.defn_icon}
                    size={20}
                    color={crumbDeleted ? '#DC2626' : theme.colors.primary}
                />
                <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text
                            style={[
                                styles.tiny,
                                {
                                    color: crumbDeleted ? '#DC2626' : theme.colors.primary,
                                    fontWeight: '700',
                                },
                            ]}
                            numberOfLines={1}
                        >
                            {crumb.defn_title}
                        </Text>
                        {crumbDeleted && (
                            <View
                                style={{
                                    paddingHorizontal: 6,
                                    paddingVertical: 1,
                                    borderRadius: 6,
                                    backgroundColor: 'rgba(220, 38, 38, 0.18)',
                                    borderWidth: 1,
                                    borderColor: 'rgba(220, 38, 38, 0.45)',
                                }}
                            >
                                <Text style={{ fontSize: 10, color: '#DC2626', fontWeight: '700' }}>
                                    DELETED
                                </Text>
                            </View>
                        )}
                    </View>
                    {!!crumb.data_title && (
                        <Text
                            style={[styles.tiny, { color: theme.colors.text, opacity: 0.75 }]}
                            numberOfLines={1}
                        >
                            {crumb.data_title}
                        </Text>
                    )}
                </View>
                {!isCurrent && (
                    <MaterialCommunityIcons
                        name="chevron-up"
                        size={20}
                        color={crumbDeleted ? '#DC2626' : theme.colors.primary}
                    />
                )}
            </TouchableOpacity>
        );
    };

    return (
        <>
            <AppHeader
                title={currentProject?.title}
                backLink={() => {
                    setCurrentData(null);
                    router.replace('/Main/');
                }}
                subTitle={currentData?.title}
                rightActions={deleted ? undefined : showMenu}
            />

            {menuVisible && hasSchema && !deleted && (
                <TouchableWithoutFeedback onPress={handleOutsidePress}>
                    <View style={lstyles.overlay}>
                        <View style={[lstyles.menu, { backgroundColor: theme.colors.background }]}>
                            <View
                                style={{
                                    ...StyleSheet.absoluteFillObject,
                                    backgroundColor: theme.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',
                                    borderRadius: 6,
                                }}
                            />
                            <Text style={[styles.label, { paddingVertical: 8, fontSize: 14 }]}>
                                {t('forms:changeLanguage')}
                            </Text>
                            {schema.form_defn.languages.map((lang, idx) => (
                                <TouchableOpacity
                                    key={idx}
                                    onPress={() => {
                                        setLanguage('::' + lang);
                                        setMenuVisible(false);
                                    }}
                                >
                                    <Text style={[
                                        styles.label,
                                        { paddingVertical: 4, paddingLeft: 5, fontSize: 12 },
                                        { color: language === '::' + lang ? theme.colors.primary : theme.colors.text },
                                    ]}>
                                        - {lang}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </View>
                </TouchableWithoutFeedback>
            )}

            <ScrollView
                contentContainerStyle={{ flexGrow: 1, paddingBottom: 60 }}
                showsVerticalScrollIndicator={false}
            >
                {breadCrumb && breadCrumb.length > 0 && (
                    <View
                        style={[
                            styles.scrollContent,
                            { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, gap: 6 },
                        ]}
                    >
                        {breadCrumb.map(renderBreadcrumb)}
                    </View>
                )}

                <View style={{ paddingHorizontal: 16, marginBottom: 20 }}>
                    <CurrentDataView formData={formData} />
                </View>

                {loadError && !hasSchema && (
                    <View style={{ paddingHorizontal: 16, marginBottom: 16 }}>
                        <Text style={[styles.tiny, { color: theme.colors.error || '#DC2626' }]}>
                            {loadError}
                        </Text>
                    </View>
                )}
            </ScrollView>

            {/* Options FAB: hidden when the record is deleted. */}
            {!deleted && (
                <TouchableOpacity
                    style={[
                        styles.inputBase,
                        {
                            position: 'absolute',
                            right: 0,
                            bottom: 0,
                            flexDirection: 'row',
                            alignItems: 'center',
                            alignSelf: 'flex-end',
                            gap: 10,
                            borderRadius: 30,
                            paddingVertical: 10,
                            paddingHorizontal: 30,
                            margin: 16,
                        },
                    ]}
                    onPress={() => setWorkflowModalVisible(true)}
                >
                    <Ionicons name="flash-outline" size={16} color={theme.colors.primary} />
                    <Text style={[styles.label, { color: theme.colors.primary, fontSize: 14 }]}>
                        {t('common:options')}
                    </Text>
                </TouchableOpacity>
            )}

            <Modal
                visible={workflowModalVisible}
                transparent={true}
                animationType="slide"
                onRequestClose={() => setWorkflowModalVisible(false)}
            >
                <Pressable
                    style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' }}
                    onPress={() => setWorkflowModalVisible(false)}
                >
                    <Pressable
                        style={{
                            backgroundColor: theme.colors.background,
                            borderTopLeftRadius: 20,
                            borderTopRightRadius: 20,
                            borderColor: theme.colors.borderColor,
                            borderWidth: 1,
                            padding: 20,
                            paddingBottom: 50,
                            maxHeight: '70%',
                        }}
                    >
                        <View
                            style={{
                                flexDirection: 'row',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                marginBottom: 20,
                            }}
                        >
                            <Text style={[styles.label, { fontSize: 18, textTransform: 'uppercase' }]}>
                                {' '}{t('common:options')}{' '}
                            </Text>
                            <TouchableOpacity onPress={() => setWorkflowModalVisible(false)}>
                                <Ionicons name="close" size={24} color={theme.colors.text} />
                            </TouchableOpacity>
                        </View>

                        {workflowRuntime && (
                            <View
                                style={{
                                    marginBottom: 20,
                                    padding: 14,
                                    borderRadius: 10,
                                    backgroundColor: theme.colors.inputBackground,
                                }}
                            >
                                <Text style={[styles.tiny, { marginBottom: 4, textTransform: 'uppercase' }]}>
                                    {t('common:currentState')}{' '}
                                </Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                    <MaterialCommunityIcons
                                        name="source-branch"
                                        size={18}
                                        color={theme.colors.primary}
                                    />
                                    <Text style={styles.label}> {workflowRuntime.workflow_state} </Text>
                                </View>
                            </View>
                        )}

                        <ScrollView
                            showsVerticalScrollIndicator={false}
                            contentContainerStyle={{ flexGrow: 1, paddingBottom: 20, paddingLeft: 15 }}
                        >
                            {formChildrenData.some(form => form.form_role !== 'CHANGE') && (
                                <Text style={[styles.tiny, { textTransform: 'uppercase' }]}>
                                    {' '}{t('common:addNew')}{' '}
                                </Text>
                            )}

                            {formChildrenData
                                .filter(form => form.form_role !== 'CHANGE')
                                .map((form, index) => (
                                    <TouchableOpacity
                                        key={`child-${form.id || index}`}
                                        style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 }}
                                        onPress={() => {
                                            setWorkflowModalVisible(false);
                                            router.push({
                                                pathname: '/Form/New',
                                                params: {
                                                    fdefn_id: `${form.id}`,
                                                    parent_id: formData.original_uuid,
                                                },
                                            });
                                        }}
                                    >
                                        <MaterialIcons name="add-circle-outline" size={24} color={theme.colors.primary} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.label}>{form.title || form.short_title}</Text>
                                        </View>
                                        <Ionicons name="chevron-forward" size={18} color={theme.colors.hint} />
                                    </TouchableOpacity>
                                ))}

                            {(availableWorkflowActions.length > 0 ||
                                formChildrenData.some(form => form.form_role === 'CHANGE')) && (
                                <Text style={[styles.tiny, { marginTop: 20, textTransform: 'uppercase' }]}>
                                    {' '}{t('common:actions')}{' '}
                                </Text>
                            )}

                            {formChildrenData
                                .filter(form => form.form_role === 'CHANGE')
                                .map((form, index) => (
                                    <TouchableOpacity
                                        key={`change-action-${form.id || index}`}
                                        style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 }}
                                        onPress={() => {
                                            setWorkflowModalVisible(false);
                                            router.push({
                                                pathname: '/Form/New',
                                                params: {
                                                    fdefn_id: `${form.id}`,
                                                    parent_id: formData.original_uuid,
                                                },
                                            });
                                        }}
                                    >
                                        <MaterialIcons name="edit" size={24} color={theme.colors.primary} />
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.label}>{form.title || form.short_title}</Text>
                                        </View>
                                        <Ionicons name="chevron-forward" size={18} color={theme.colors.hint} />
                                    </TouchableOpacity>
                                ))}

                            {availableWorkflowActions.map((action, index) => (
                                <TouchableOpacity
                                    key={`action-${index}`}
                                    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 }}
                                    onPress={async () => {
                                        setWorkflowModalVisible(false);
                                        if (action.transition_form_id) {
                                            const fdefn_id = await select(
                                                'form_defn',
                                                'form_id = ?',
                                                [action.transition_form_id],
                                                'id',
                                            );
                                            router.push({
                                                pathname: '/Form/New',
                                                params: {
                                                    fdefn_id: `${fdefn_id[0].id}`,
                                                    parent_id: formData.original_uuid,
                                                    workflow_action: JSON.stringify(action),
                                                },
                                            });
                                        }
                                    }}
                                >
                                    <FormIcons
                                        iconName={action.icon_name || 'materialicons:play-circle-outline'}
                                        size={24}
                                        color={action.icon_color || theme.colors.primary}
                                    />
                                    <View style={{ flex: 1 }}>
                                        <Text style={styles.label}> {action.label} </Text>
                                    </View>
                                    <Ionicons name="chevron-forward" size={18} color={theme.colors.hint} />
                                </TouchableOpacity>
                            ))}

                            {workflowLogs.length > 0 && (
                                <TouchableOpacity
                                    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, gap: 12 }}
                                    onPress={() => {
                                        setWorkflowModalVisible(false);
                                        router.push({
                                            pathname: '/Workflow/Logs',
                                            params: { form_data_uuid: formData.original_uuid },
                                        });
                                    }}
                                >
                                    <MaterialCommunityIcons name="history" size={22} color={theme.colors.text} />
                                    <Text style={styles.label}> {t('common:viewWorkflowLogs')} </Text>
                                </TouchableOpacity>
                            )}
                        </ScrollView>

                        <TouchableOpacity
                            style={[styles.inputBase, lstyles.actionItem]}
                            onPress={() => {
                                setWorkflowModalVisible(false);
                                setCurrentData(null);
                                router.replace('/Main/');
                            }}
                        >
                            <Ionicons name="home-outline" size={22} color={theme.colors.text} />
                            <Text style={styles.label}>{t('common:backToProjectHome')}</Text>
                        </TouchableOpacity>
                    </Pressable>
                </Pressable>
            </Modal>
        </>
    );
};

export default FormDataView;

const lstyles = StyleSheet.create({
    overlay: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'transparent',
        zIndex: 100,
        justifyContent: 'flex-start',
        alignItems: 'flex-end',
    },
    menu: {
        marginTop: 80,
        marginRight: 15,
        borderRadius: 6,
        paddingVertical: 8,
        paddingHorizontal: 12,
        width: 190,
        elevation: 5,
        zIndex: 101,
    },
    actionItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderTopWidth: 1,
        paddingVertical: 16,
        gap: 12,
    },
});