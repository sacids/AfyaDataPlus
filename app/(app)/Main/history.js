// history.js — sibling of workflow.js in the same folder
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    RefreshControl,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';

import { AppHeader } from '../../../components/layout/AppHeader';
import { ScreenWrapper } from '../../../components/layout/ScreenWrapper';
import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import useProjectStore from '../../../store/projectStore';
import { select } from '../../../utils/database';


// ---------------------------------------------------------------------------
// Visual mapping — one place to tweak icon/color choices per action type
// ---------------------------------------------------------------------------
const ACTION_VISUALS = {
    submission: {
        icon: 'document-text-outline',
        color: '#BAC8FF',        // pale indigo
        labelKey: 'submission',
    },
    workflow: {
        icon: 'git-network-outline',
        color: '#96F2D7',        // pale teal
        labelKey: 'workflow',
    },
    change_request: {
        icon: 'create-outline',
        color: '#FFD8A8',        // pale orange
        labelKey: 'change_request',
    },
    delete: {
        icon: 'trash-outline',
        color: '#FFC9C9',        // pale red
        labelKey: 'delete',
    },
    edit: {
        icon: 'pencil-outline',
        color: '#A5D8FF',        // pale ocean blue
        labelKey: 'edit',
    },
    system: {
        icon: 'settings-outline',
        color: '#D0BFFF',        // pale slate blue
        labelKey: 'system',
    },
};

const getVisual = (log) => {
    // Failed change requests get a distinct icon/color regardless of action_type
    if (log.action_code === 'failed') {
        return { icon: 'close-circle-outline', color: '#C92A2A' };
    }
    return ACTION_VISUALS[log.action_type] || {
        icon: 'information-circle-outline',
        color: '#555',
    };
};


// ---------------------------------------------------------------------------
// Human-readable timestamps
// ---------------------------------------------------------------------------
const formatTimestamp = (iso) => {
    if (!iso) return '';
    try {
        const d = new Date(iso);
        const now = new Date();
        const sameDay =
            d.getFullYear() === now.getFullYear() &&
            d.getMonth() === now.getMonth() &&
            d.getDate() === now.getDate();

        if (sameDay) {
            return d.toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
            });
        }

        return d.toLocaleString(undefined, {
            year: 'numeric',
            month: 'short',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return iso;
    }
};


// ---------------------------------------------------------------------------
// Payload detail panel — rendered when a row is expanded
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Payload detail panel — rendered when a row is expanded
// ---------------------------------------------------------------------------
function PayloadView({ payload }) {

    const theme = useTheme();
    const styles = getStyles(theme);

    const rows = (pairs) =>
        pairs
            .filter(([, v]) => v !== null && v !== undefined && v !== '')
            .map(([k, v], i) => (
                <View
                    key={i}
                    style={{ flexDirection: 'row', marginBottom: 3 }}
                >
                    <Text style={[styles.tiny, { width: 110, opacity: 0.65 }]}>
                        {k}
                    </Text>
                    <Text
                        style={[styles.tiny, { flex: 1 }]}     // ← body styling
                        selectable
                    >
                        {typeof v === 'boolean'
                            ? v ? 'Yes' : 'No'
                            : typeof v === 'object'
                                ? JSON.stringify(v)
                                : String(v)}
                    </Text>
                </View>
            ));

    const sections = [];

    if (payload?.workflow) {
        const w = payload.workflow;
        sections.push({
            title: 'Workflow Transition',
            body: rows([
                ['From', w.from],
                ['To', w.to],
                ['Action', w.action],
                ['Allow offline', w.allow_offline],
                ['Transition form', w.transition_form_uuid],
            ]),
        });
    }

    if (payload?.change) {
        const c = payload.change;
        sections.push({
            title: 'Change Request',
            body: rows([
                ['Role', c.role],
                ['Change request', c.change_request_uuid],
                ['Target', c.target_uuid],
                ['Previous instance', c.previous_instance_uuid],
                ['New instance', c.new_instance_uuid],
                ['Succeeded', c.success],
                ['Message', c.message],
            ]),
        });
    }

    if (payload?.submission) {
        const s = payload.submission;
        //console.log(s);
        sections.push({
            title: 'Submission',
            body: rows([
                ['Form role', s.form_role],
                ['Form ID', s.form_id],
            ]),
        });
    }

    if (sections.length === 0) {
        return (
            <Text
                style={[styles.tiny, { fontFamily: 'monospace' }]}   // ← body styling
                selectable
            >
                {JSON.stringify(payload ?? {}, null, 2)}
            </Text>
        );
    }

    return (
        <View>
            {sections.map((s, idx) => (
                <View key={idx} style={{ marginBottom: 10 }}>
                    <Text
                        style={[
                            styles.label,
                            {
                                fontSize: 12,
                                fontWeight: 'bold',
                                marginBottom: 4,
                            },
                        ]}
                    >
                        {s.title}
                    </Text>
                    {s.body}
                </View>
            ))}
        </View>
    );
}

// ---------------------------------------------------------------------------
// Main screen
// ---------------------------------------------------------------------------
export default function HistoryScreen() {
    const { currentData, currentProject, setCurrentData } = useProjectStore();
    const theme = useTheme();
    const styles = getStyles(theme);

    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [expandedId, setExpandedId] = useState(null);

    const fetchLogs = useCallback(async () => {
        if (!currentData || !currentProject) {
            setLogs([]);
            return;
        }

        try {
            // Lineage anchor — survives clones produced by change requests
            const lineageUuid =
                currentData.original_uuid || currentData.uuid;

            const rows = await select(
                'tb_instance_logs',
                'record_uuid = ? AND project_id = ?',
                [lineageUuid, currentProject.project],
                '*',
                false,
                true,
            );

            // Latest first — the top row is always the most recent event
            const sorted = (rows || []).sort(
                (a, b) => new Date(b.created_at) - new Date(a.created_at),
            );

            setLogs(sorted);
        } catch (error) {
            console.error('Error fetching instance logs:', error);
            setLogs([]);
        }
    }, [currentData, currentProject]);

    // Fetch on mount and whenever the selected record changes
    useEffect(() => {
        setLoading(true);
        fetchLogs().finally(() => setLoading(false));
    }, [fetchLogs]);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await fetchLogs();
        setRefreshing(false);
    }, [fetchLogs]);

    const renderLogItem = ({ item }) => {
        const visual = getVisual(item);
        const isExpanded = expandedId === item.id;

        // Parse payload once per render; empty object if malformed
        let payload = {};
        if (item.payload) {
            try {
                payload =
                    typeof item.payload === 'string'
                        ? JSON.parse(item.payload)
                        : item.payload;
            } catch {
                payload = {};
            }
        }

        return (
            <View>
                <TouchableOpacity
                    onPress={() =>
                        setExpandedId(isExpanded ? null : item.id)
                    }
                >
                    <View
                        style={[
                            styles.inputBase,
                            {
                                flexDirection: 'row',
                                alignItems: 'flex-start',
                                paddingVertical: 12,
                            },
                        ]}
                    >
                        <Ionicons
                            name={visual.icon}
                            size={24}
                            color={visual.color}
                            style={{ marginTop: 2 }}
                        />

                        <View style={{ flex: 1, marginHorizontal: 10 }}>
                            <Text style={styles.label}>
                                {item.action_label || item.action_code}
                            </Text>

                            <Text style={[styles.tiny, { marginTop: 2 }]}>
                                {formatTimestamp(item.created_at)}
                                {item.actor_name
                                    ? `  ·  ${item.actor_name}`
                                    : ''}
                            </Text>

                            {item.description ? (
                                <Text
                                    style={[
                                        styles.tiny,
                                        { marginTop: 4, opacity: 0.85 },
                                    ]}
                                >
                                    {item.description}
                                </Text>
                            ) : null}
                        </View>

                        <MaterialCommunityIcons
                            name={
                                isExpanded
                                    ? 'chevron-up'
                                    : 'chevron-down'
                            }
                            size={20}
                            color={theme.colors.secText}
                        />
                    </View>
                </TouchableOpacity>

                {isExpanded && (
                    <View
                        style={{
                            borderLeftWidth: 1,
                            borderLeftColor: theme.colors.inputBorder,
                            borderStyle: 'dashed',
                            marginLeft: 10,
                            paddingTop: 12,
                            paddingLeft: 15,
                            paddingBottom: 12,
                        }}
                    >
                        <PayloadView payload={payload} />
                    </View>
                )}
            </View>
        );
    };

    if (loading) {
        return (
            <ScreenWrapper>
                <ActivityIndicator size="large" />
            </ScreenWrapper>
        );
    }

    return (
        <ScreenWrapper>
            <AppHeader
                title="History"
                backLink={() => {
                    setCurrentData(null);
                    router.replace('/(app)/Main/');
                }}
                searchEnabled={false}
            />

            {logs.length > 0 ? (
                <FlashList
                    data={logs}
                    renderItem={renderLogItem}
                    keyExtractor={(item) => String(item.id)}
                    contentContainerStyle={{ padding: 10 }}
                    estimatedItemSize={90}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={onRefresh}
                            colors={[theme.colors.primary]}
                            tintColor={theme.colors.primary}
                        />
                    }
                />
            ) : (
                <View style={{ padding: 20 }}>
                    <Text style={styles.label}>No history yet.</Text>
                    <Text style={[styles.tiny, { marginTop: 6 }]}>
                        Activity for this record will appear here as it
                        moves through submissions, workflow transitions, and
                        change requests.
                    </Text>
                </View>
            )}
        </ScreenWrapper>
    );
}