import { EvilIcons, Ionicons, MaterialCommunityIcons, Octicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
// Imported Clipboard directly from 'react-native' to avoid native module missing errors
import { ActivityIndicator, Alert, Clipboard, Image, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { refreshCredentials } from '../../api/axiosInstance'
import { getStyles } from '../../constants/styles'
import { useTheme } from '../../context/ThemeContext'
import { useAuthStore } from '../../store/authStore'
import { useFilterStore } from '../../store/filterStore'
import useProjectStore from '../../store/projectStore'
import { select } from '../../utils/database'
import { getProjectData, getProjectFiles, getProjectForms, submitProjectData, syncDiseaseKnowledge, syncInstanceLogs, syncProjectReactions, syncWorkflowData } from '../../utils/services'
import { clearSyncCache, isRecentlySynced, markSynced } from '../../utils/syncState'
import { AppHeader } from '../layout/AppHeader'

const AFYA_LOGO = require('../../assets/images/AfyaDataLogo.png');
const MAX_LOG_LINES = 500;

const ProjectDetailView = ({ project }) => {

  const { currentProject, setCurrentProject, setCurrentData, userData } = useProjectStore();
  const setFilter = useFilterStore((state) => state.setFilter);
  const { t } = useTranslation();
  const theme = useTheme();

  const styles = getStyles(theme);
  const { user } = useAuthStore()

  const [ready, setReady] = useState(false);
  const [formDefns, setFormDefns] = useState([]);
  const [curProjectStats, setCurrentProjetStats] = useState({});
  const [logsModalVisible, setLogsModalVisible] = useState(false);

  const [syncLogs, setSyncLogs] = useState(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [syncingStates, setSyncingStates] = useState({
    forms: false,
    submit: false,
    data: false,
  });

  // Single source of truth for "which project are we syncing/queries".
  // currentProject is hydrated from the store, but `project` prop is
  // always available. Fall back so the first render is never undefined.
  //const activeProject = currentProject?.project ?? project ?? null;

  const activeProject = useMemo(() => {
    const p = currentProject?.project ?? project ?? null;
    // Ensure it's a scalar ID, not an object
    if (p && typeof p === 'object') return p.project ?? p.id ?? null;
    return p;
  }, [currentProject, project]);



  const appendLog = (message) => {
    if (message === null || message === undefined) return;

    // Coerce anything to a string; also handle Error objects nicely
    let text;
    if (typeof message === 'string') {
      text = message;
    } else if (message instanceof Error) {
      text = message.message || String(message);
    } else if (typeof message === 'object') {
      try {
        text = JSON.stringify(message);
      } catch {
        text = String(message);
      }
    } else {
      text = String(message);
    }

    if (!text) return;

    setSyncLogs((prev) => {
      const base = typeof prev === 'string' ? prev : '';
      const next = base ? base + '\n' + text : text;
      const lines = next.split('\n');
      return lines.length > MAX_LOG_LINES ? lines.slice(-MAX_LOG_LINES).join('\n') : next;
    });
  };

  const goToSettings = useMemo(() => [
    { icon: 'settings', onPress: () => router.push('Project/Settings') }
  ], []);

  // Safe wrapper to close and reset logs
  const handleCloseModal = () => {
    setSyncLogs(null);
    setLogsModalVisible(false);
  };

  // Uses React Native core Clipboard string setter
  const copyToClipboard = () => {
    if (syncLogs) {
      Clipboard.setString(syncLogs);
      Alert.alert(t('common:success') || "Copied", t('projects:copiedToClipboard') || "Logs copied to clipboard!");
    }
  };

  const getProjectStats = async (project_uuid) => {
    try {
      const current_user = user?.globalUsername;

      if (!current_user) {
        return { total: 0, draft: 0, finalized: 0, sent: 0, archived: 0, unseen: 0 };
      }

      const sanitizedUser = current_user.replace(/'/g, "''");

      const select_str = `
                      COUNT(*) as total,
                      SUM(CASE WHEN status = 'finalized' THEN 1 ELSE 0 END) as finalized,
                      SUM(CASE WHEN status = 'draft' THEN 1 ELSE 0 END) as draft,
                      SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) as sent,
                      SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END) as archived,
                      SUM(CASE 
                        WHEN seen_by IS NULL OR seen_by = '' THEN 1
                        WHEN INSTR(',' || seen_by || ',', ',${sanitizedUser},') = 0 THEN 1 
                        ELSE 0 
                      END) as unseen`;

      const result = await select(
        'form_data',
        'project = ? and parent_id is null',
        [project_uuid],
        select_str
      );

      return {
        total: result[0]?.total || 0,
        finalized: result[0]?.finalized || 0,
        draft: result[0]?.draft || 0,
        sent: result[0]?.sent || 0,
        archived: result[0]?.archived || 0,
        unseen: result[0]?.unseen || 0,
      };
    } catch (error) {
      console.error("Error fetching project stats:", error);
      return { total: 0, draft: 0, finalized: 0, sent: 0, archived: 0, unseen: 0 };
    }
  };

  const getProjectFormDefinitions = async (project_uuid) => {
    try {
      return await select('form_defn', 'project = ?', [project_uuid], 'id, form_id, title, version, icon, is_root, short_title', " is_root DESC ");
    } catch (error) { return [] }
  };

  const refreshProjectData = async () => {
    if (!activeProject) return;
    const pStats = await getProjectStats(activeProject);
    setCurrentProjetStats(pStats);
    const fDefn = await getProjectFormDefinitions(activeProject);
    setFormDefns(fDefn);
  };

  useEffect(() => {
    let cancelled = false;

    // PHASE 1 — fast: local DB only
    async function loadLocal() {
      if (!activeProject) {
        if (!cancelled) setReady(true);
        return;
      }
      try {
        const [pStats, fDefn] = await Promise.all([
          getProjectStats(activeProject),
          getProjectFormDefinitions(activeProject),
        ]);
        if (cancelled) return;
        setCurrentProjetStats(pStats);
        setFormDefns(fDefn);
      } catch (e) {
        console.error('local load failed', e);
      } finally {
        if (!cancelled) setReady(true);   // show UI immediately
      }
    }

    // PHASE 2 — background: check per-scope freshness, run only stale pieces
    async function loadRemote() {
      if (!activeProject) return;
      if (cancelled) return;

      try {
        // Independently check each scope so the per-button markSynced calls
        // actually pay off next mount.
        const [formsFresh, dataFresh] = await Promise.all([
          isRecentlySynced(activeProject, 'forms'),
          isRecentlySynced(activeProject, 'data'),
        ]);

        if (cancelled) return;
        if (formsFresh && dataFresh) return;   // nothing to do

        // ---- forms scope ----
        if (!formsFresh) {
          await Promise.all([
            getProjectForms(activeProject, appendLog),
            syncProjectReactions(activeProject, appendLog),
            refreshCredentials(),
          ]);
          await getProjectFiles(activeProject, appendLog);
          if (cancelled) return;
          await markSynced(activeProject, 'forms');
        }

        // ---- data scope ----
        if (!dataFresh) {
          await getProjectData(activeProject, appendLog);
          await syncWorkflowData(activeProject, appendLog);
          await syncInstanceLogs(activeProject, appendLog);
          await syncDiseaseKnowledge(activeProject, appendLog);
          if (cancelled) return;
          await markSynced(activeProject, 'data');
        }

        if (cancelled) return;
        await refreshProjectData();
      } catch (e) {
        console.error('background sync failed', e);
      }
    }

    if (!project) return;

    loadLocal();       // await nothing — let UI paint ASAP
    loadRemote();      // fire in background

    return () => { cancelled = true; };
  }, [project, currentProject?.project]);

  if (!ready) return <ActivityIndicator style={{ flex: 1 }} />;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {
        currentProject?.project_image_local ? (
          <Image
            source={{ uri: currentProject?.project_image_local }}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              width: '100%',
              height: '60%',
            }}
            resizeMode="contain"
          />
        ) : (
          <Image
            source={AFYA_LOGO}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              width: '100%',
              height: '60%',
            }}
            resizeMode="contain"
          />
        )
      }
      <AppHeader
        title={currentProject?.instance_url?.replace(/^https?:\/\//, '').replace(/\/$/, '') ?? ''}
        searchEnabled={false}
        rightActions={goToSettings}
      />

      {/* Main Container */}
      <View style={{ flex: 1, paddingHorizontal: 16 }}>

        <View style={{ flex: 4, justifyContent: 'center', alignItems: 'flex-start' }}>
          {/* The container below is now perfectly centered vertically, and pinned to the left */}
          <View
            style={[
              {
                padding: 16,
                width: '80%',
                gap: 10,
                borderTopLeftRadius: 26,
                borderBottomRightRadius: 26,
                backgroundColor: theme.colors.primary + 'D9',
                borderColor: theme.colors.primary,
                borderWidth: 1,
              },
            ]}
          >
            {/* Top Section: Main Project Detail Trigger Link */}
            <TouchableOpacity
              onPress={() => router.push('/(app)/Project/Detail')}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                width: '100%',
              }}
            >
              <Image
                source={AFYA_LOGO}
                style={[localStyles.logoImage, { backgroundColor: theme.colors.background }]}
                resizeMode="contain"
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: 'white',
                    fontSize: 20,
                    fontWeight: '600',
                  }}
                >
                  {currentProject?.title || 'Project Details'}
                </Text>

                {currentProject?.instance_url && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <MaterialCommunityIcons name="earth" size={14} color="white" />
                    <Text style={[styles.hint, { color: 'white' }]}>{currentProject.instance_url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</Text>
                  </View>
                )}
              </View>
            </TouchableOpacity>

            {/* Bottom Section: Show Logs aligned perfectly to the bottom-right */}
            {syncLogs && (
              <View style={{ width: '100%', alignItems: 'flex-end' }}>
                <TouchableOpacity
                  onPress={() => setLogsModalVisible(true)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingVertical: 2,
                    paddingHorizontal: 4,
                  }}
                >
                  <MaterialCommunityIcons
                    name="text-box-search-outline"
                    size={16}
                    color="white"
                  />
                  <Text
                    style={{
                      color: 'white',
                      fontSize: 13,
                      fontWeight: '600',
                    }}
                  >
                    {t('projects:showSyncLogs')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
        {/* Grid Section */}
        <View style={{ flex: 5, marginTop: 10 }}>

          <View style={[localStyles.gridRow]}>
            <TouchableOpacity
              onPress={() => {
                setFilter({ key: 'status', value: 'All', label: 'All' });
                router.push('(app)/Main/FormDataList')
              }}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            >
              <View style={localStyles.iconBadgeRow}>
                <MaterialCommunityIcons name="file-eye-outline" size={64} color={theme.colors.primary} />
                <View style={[localStyles.badge, { backgroundColor: theme.colors.primary }]}>
                  <Text style={localStyles.badgeText}>{curProjectStats.total || 0}</Text>
                </View>
              </View>
              <Text style={styles.tiny}>{t('common:total')}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setFilter({ key: 'has_seen', value: 0, label: 'New' });
                router.push('/(app)/Main/FormDataList');
              }}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            ><View style={localStyles.iconBadgeRow}>
                <MaterialCommunityIcons
                  name="file-eye-outline"
                  size={64}
                  color={curProjectStats?.unseen ? '#78A083' : theme.colors.primary}
                />
                {curProjectStats?.unseen ? (
                  <View style={[localStyles.badge, { backgroundColor: '#78A083' }]}>
                    <Text style={localStyles.badgeText}>{curProjectStats.unseen}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.tiny, { color: curProjectStats?.unseen ? '#78A083' : theme.colors.primary }]}>
                {t('common:new')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={[localStyles.gridRow,]}>
            <TouchableOpacity
              onPress={async () => {
                setSyncLogs('Starting form sync...');
                setSyncingStates(prev => ({ ...prev, ['forms']: true }));
                setIsSyncing(true);
                try {
                  await getProjectForms(activeProject, appendLog);
                  appendLog('Syncing reactions...');
                  await syncProjectReactions(activeProject, appendLog);
                  appendLog('Syncing Project Data.');
                  await refreshCredentials();
                  appendLog('Credentials refreshed.');
                  appendLog('Syncing project files...');
                  await getProjectFiles(activeProject, appendLog);
                  await refreshProjectData();
                  appendLog('Project data refreshed.');
                  await markSynced(activeProject, 'forms');
                } catch (e) {
                  appendLog('Error: ' + e.message);
                } finally {
                  setIsSyncing(false);
                  setSyncingStates(prev => ({ ...prev, ['forms']: false }));
                }
              }}
              disabled={syncingStates.forms || isSyncing}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            >
              {syncingStates.forms ? (
                <View style={localStyles.loaderContainer}>
                  <ActivityIndicator size="large" color={theme.colors.primary} />
                </View>
              ) : (
                <>
                  <MaterialCommunityIcons name="file-download-outline" size={64} color={theme.colors.primary} />
                  <Text style={[styles.tiny, { textAlign: 'center' }]}>{t('projects:fetchForms')}</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => router.push('/Form/ProjectForms')}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            >
              <View style={localStyles.iconBadgeRow}>
                <MaterialCommunityIcons name="file-document-plus-outline" size={64} color={theme.colors.primary} />
                <View style={[localStyles.badge, { backgroundColor: theme.colors.primary }]}>
                  <Text style={localStyles.badgeText}>{formDefns.length || 0}</Text>
                </View>
              </View>
              <Text style={[styles.tiny, { textAlign: 'center' }]}>{t('projects:addData')}</Text>
            </TouchableOpacity>
          </View>

          <View style={[localStyles.gridRow]}>
            <TouchableOpacity
              onPress={async () => {
                setSyncLogs('Starting form sync...');
                setIsSyncing(true);
                setSyncingStates(prev => ({ ...prev, ['data']: true }));
                try {
                  appendLog('Syncing Project Data.');
                  await getProjectData(activeProject, appendLog);
                  appendLog('Syncing workflow data...');
                  await syncWorkflowData(activeProject, appendLog);
                  appendLog('Syncing instance Logs');
                  await syncInstanceLogs(activeProject, appendLog);
                  appendLog('Project data fetched.');
                  await syncDiseaseKnowledge(activeProject, appendLog);
                  appendLog('Disease knowledge synced.');
                  await refreshProjectData();
                  appendLog('Project data refreshed.');
                  await markSynced(activeProject, 'data');
                } catch (e) {
                  appendLog('Error: ' + e.message);
                } finally {
                  setIsSyncing(false);
                  setSyncingStates(prev => ({ ...prev, ['data']: false }));
                }
              }}
              onLongPress={async () => {
                setSyncLogs('Starting full data sync...');
                setIsSyncing(true);
                setSyncingStates(prev => ({ ...prev, ['data']: true }));
                try {
                  // Invalidate cache FIRST so a crash mid-sync leaves it stale
                  await clearSyncCache(activeProject, 'data');

                  appendLog('Syncing Project Data.');
                  await getProjectData(activeProject, appendLog, { incrementalSync: false, forceFullSync: true });
                  appendLog('Project data fetched.');
                  appendLog('Syncing instance Logs');
                  await syncInstanceLogs(activeProject, appendLog);
                  await syncDiseaseKnowledge(activeProject, appendLog, true);
                  appendLog('Disease knowledge synced.')
                  await refreshProjectData();
                  appendLog('Project data refreshed.');

                  // Mark ONLY on success
                  await markSynced(activeProject, 'data', 'full');
                } catch (e) {
                  appendLog('Error: ' + e.message);
                } finally {
                  setIsSyncing(false);
                  setSyncingStates(prev => ({ ...prev, ['data']: false }));
                }
              }}
              disabled={syncingStates.data || isSyncing}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            >
              {syncingStates.data ? (
                <View style={localStyles.loaderContainer}>
                  <ActivityIndicator size="large" color={theme.colors.primary} />
                </View>
              ) : (
                <>
                  <MaterialCommunityIcons name="file-sync-outline" size={64} color={theme.colors.primary} />
                  <Text style={[styles.tiny, { textAlign: 'center' }]}>{t('projects:fetchData')}</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={async () => {
                setSyncLogs('Preparing data for submission...');
                setIsSyncing(true);
                setSyncingStates(prev => ({ ...prev, ['submit']: true }));
                try {
                  await submitProjectData(activeProject, appendLog);
                  appendLog('Submission finished.');
                  await syncWorkflowData(activeProject, appendLog);
                  appendLog('Workflow data synced.');
                  await refreshProjectData();
                  await markSynced(activeProject, 'submit');
                } catch (e) {
                  appendLog('Submission failed.');
                } finally {
                  setIsSyncing(false);
                  setSyncingStates(prev => ({ ...prev, ['submit']: false }));
                }
              }}
              disabled={syncingStates.submit || isSyncing}
              style={[styles.card, localStyles.gridBox, { backgroundColor: theme.colors.inputBackground + 'ED' }]}
            >
              {syncingStates.submit ? (
                <View style={localStyles.loaderContainer}>
                  <ActivityIndicator size="large" color={theme.colors.primary} />
                </View>
              ) : (
                <>
                  <View style={localStyles.iconBadgeRow}>
                    <MaterialCommunityIcons name="receipt-send-outline" size={64} color={theme.colors.primary} />
                    <View style={[localStyles.badge, { backgroundColor: theme.colors.primary }]}>
                      <Text style={localStyles.badgeText}>{curProjectStats.finalized || 0}</Text>
                    </View>
                  </View>
                  <Text style={[styles.tiny, { textAlign: 'center' }]}>{t('projects:submitData')}</Text>
                </>
              )}
            </TouchableOpacity>
          </View>

        </View>
      </View>

      {/* Bottom Actions Container */}
      <View style={{ paddingHorizontal: 16, paddingBottom: 10, gap: 10 }}>

        {/* Group list & Switch Project Row */}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <TouchableOpacity style={[styles.inputBase, { flexDirection: 'row', flex: 1, padding: 0, paddingLeft: 5, justifyContent: 'flex-start', alignItems: 'center' }, { backgroundColor: theme.colors.inputBackground + 'ED' }]}>
            <EvilIcons name="user" size={35} color={theme.colors.primary} />
            <TouchableOpacity
              onLongPress={() => {
                const groupsList = (userData?.groups || []);
                if (groupsList.length > 0) {
                  Alert.alert("User Groups", groupsList.join('\n'), [{ text: "OK" }]);
                }
              }}
              activeOpacity={0.7}
            >
              <View style={{ paddingHorizontal: 5 }}>
                <Text
                  style={[styles.tiny, { color: theme.colors.secText }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {user?.fullName || []}
                </Text>
                <Text
                  style={[styles.tiny, { color: theme.colors.primary }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  GROUPS: {(userData?.groups || []).join(', ').toUpperCase().replace(/[_-]/g, ' ')}
                </Text>
              </View>
            </TouchableOpacity>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.inputBase, { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary + 'ED' }]}
            onPress={() => {
              setCurrentData(null);
              setCurrentProject(null);
              setFilter({ key: 'status', value: 'All', label: 'All' });
            }}
          >
            <Octicons name="arrow-switch" size={24} color="white" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Logs Modal View */}
      <Modal
        visible={logsModalVisible}
        animationType="slide"
        onRequestClose={handleCloseModal}
      >
        <View style={{ flex: 1, padding: 20, backgroundColor: theme.colors.background }}>
          <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: 'bold', marginBottom: 15 }}>
            {t('projects:syncLogs')}
          </Text>

          <ScrollView style={{ flex: 1, backgroundColor: theme.colors.inputBackground, padding: 12, borderRadius: 8, marginBottom: 20 }}>
            <Text style={{ color: theme.colors.text, fontSize: 14 }}>
              {syncLogs}
            </Text>
          </ScrollView>

          {/* Modal Buttons */}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <TouchableOpacity
              onPress={copyToClipboard}
              style={[styles.inputBase, { flex: 1, backgroundColor: theme.colors.primary, borderColor: theme.colors.primary, flexDirection: 'row', gap: 8, justifyContent: 'center' }]}
            >
              <MaterialCommunityIcons name="content-copy" size={20} color="white" />
              <Text style={{ color: 'white', fontWeight: 'bold' }}>{t('common:copy') || "Copy Logs"}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleCloseModal}
              style={[styles.inputBase, { flex: 1, backgroundColor: 'transparent', borderColor: theme.colors.text, flexDirection: 'row', gap: 8, borderWidth: 1, justifyContent: 'center' }]}
            >
              <Ionicons name="close-circle-outline" size={20} color={theme.colors.text} />
              <Text style={{ color: theme.colors.text, fontWeight: 'bold' }}>{t('common:close') || "Close"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

    </View >
  )
}

const localStyles = StyleSheet.create({
  gridBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    flex: 1,
  },
  iconBadgeRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  badge: {
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 4,
  },
  badgeText: {
    fontSize: 10,
    color: 'white',
    fontWeight: 'bold',
    textAlign: 'center',
  },
  loaderContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },

  logoImage: {
    width: 20,
    height: 20,
    borderRadius: 10,
  },
});

export default ProjectDetailView;