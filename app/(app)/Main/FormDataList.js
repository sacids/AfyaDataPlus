import { Ionicons, MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import FormDataHeader from '../../../components/FormDataHeader';
import FormDataItem from '../../../components/FormDataItem';
import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import { useAuthStore } from '../../../store/authStore';
import { useFilterStore } from '../../../store/filterStore';
import useProjectStore from '../../../store/projectStore';
import { getFormData, update } from '../../../utils/database';
import { handleFormSubmission } from '../../../utils/services';

export default function FormDataList() {
  const router = useRouter();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const styles = getStyles(theme);

  const { user } = useAuthStore();
  const activeFilter = useFilterStore((state) => state.activeFilter);
  const { currentProject, setCurrentData, currentData } = useProjectStore();

  const [data, setData] = useState([]);
  const [filteredData, setFilteredData] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [swipedItemId, setSwipedItemId] = useState(null);
  const [submittingIds, setSubmittingIds] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [showFormStatus, setShowFormStatus] = useState(false);
  const [formStatus, setFormStatus] = useState(t('sync:readyToSync'));

  // Keyed reset functions so every row can be reset independently
  const resetSwipeRef = useRef(new Map());
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // ---------- Data Fetching ----------
  const fetchSeqRef = useRef(0);

  const fetchData = useCallback(async () => {
    if (!currentProject?.project) return;
    const seq = ++fetchSeqRef.current;
    try {
      const results = currentData?.original_uuid
        ? await getFormData(user?.globalUsername, currentProject.project, currentData.original_uuid, false)
        : await getFormData(user?.globalUsername, currentProject.project, null, false);
      if (seq !== fetchSeqRef.current) return;   // a newer fetch started; drop this one
      setData(results);
      setSelectedIds((prev) => prev.filter((id) => results.some((r) => r.id === id)));
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Error fetching data:', error);
      Alert.alert(t('errors:errorTitle'), t('errors:failedLoad'));
    }
  }, [user?.globalUsername, currentProject?.project, currentData?.original_uuid, t]);

  const initialize = useCallback(async () => {
    setRefreshing(true); 
    try {
      await fetchData();
    } catch (error) {
      console.error('Error during initialization:', error);
      if (!isMountedRef.current) return;
      Alert.alert(
        t('errors:errorTitle'),
        `${t('errors:failedLoad')}: ${error.message}`
      );
    } finally {
      if (isMountedRef.current) setRefreshing(false);
    }
  }, [fetchData, t]);

  useFocusEffect(
    useCallback(() => {
      initialize();
      return () => {
        // cleanup if needed
      };
    }, [initialize])
  );

  // ---------- Filtering ----------

  useEffect(() => {
    let tempData = [...data];

    if (searchQuery) {
      const sq = searchQuery.toLowerCase();
      tempData = tempData.filter(
        (item) => item.title && item.title.toLowerCase().includes(sq)
      );
    }

    if (activeFilter) {
      const { key, value, isMetaJson } = activeFilter;

      if (key === 'archived' && value === true) {
        tempData = tempData.filter((item) => item.archived);
      } else {
        tempData = tempData.filter((item) => !item.archived);

        if (key === 'has_seen' && value === 0) {
          tempData = tempData.filter((item) => item.has_seen === 0);
        } else if (value !== 'All') {
          if (isMetaJson || key.startsWith('meta__')) {
            tempData = tempData.filter(
              (item) =>
                item.form_data &&
                item.form_data[key] !== undefined &&
                String(item.form_data[key]).toLowerCase() ===
                String(value).toLowerCase()
            );
          } else {
            tempData = tempData.filter(
              (item) =>
                item[key] !== undefined &&
                item[key] !== null &&
                String(item[key]).toLowerCase() ===
                String(value).toLowerCase()
            );
          }
        }
      }
    }

    setFilteredData(tempData);

    // Prune any selection that is no longer visible
    setSelectedIds((prev) =>
      prev.filter((id) => tempData.some((item) => item.id === id))
    );
  }, [data, searchQuery, activeFilter]);

  // ---------- Selection ----------

  const allSelected = useMemo(
    () =>
      filteredData.length > 0 && selectedIds.length === filteredData.length,
    [filteredData, selectedIds]
  );

  const toggleSelection = useCallback((id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredData.map((item) => item.id));
    }
  }, [allSelected, filteredData]);

  const clearSelections = useCallback(() => {
    setSelectedIds([]);
  }, []);

  // ---------- Low-level action appliers ----------

  const applySoftFlagToUuids = useCallback(
    async (uuids, column) => {
      if (!uuids.length) return;
      const placeholders = uuids.map(() => '?').join(',');
      await update(
        'form_data',
        { [column]: 1 },
        `uuid IN (${placeholders})`,
        uuids
      );
    },
    []
  );

  // Resolves visible IDs to their UUIDs
  const resolveUuids = useCallback(
    (ids) => {
      const byId = new Map(data.map((d) => [d.id, d]));
      return ids
        .map((id) => byId.get(id)?.uuid)
        .filter(Boolean);
    },
    [data]
  );

  // ---------- Single-item actions (from swipe / context menu) ----------

  const confirmSingleAction = useCallback(
    (uuid, action) => {
      if (!uuid) return;

      let message = '';
      let alertTitle = '';
      switch (action) {
        case 'delete':
          message = t('data:confirmDelete');
          alertTitle = t('data:confirmAction');
          break;
        case 'archive':
          message = t('data:confirmArchive');
          alertTitle = t('data:confirmAction');
          break;
        case 'submit': {
          const item = data.find((d) => d.uuid === uuid);
          if (!item) return;
          submitItems([item]);
          return;
        }
        default:
          message = t('alerts:confirmation');
          alertTitle = t('alerts:confirmation');
      }

      Alert.alert(alertTitle, message, [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:ok'),
          onPress: async () => {
            try {
              await applySoftFlagToUuids(
                [uuid],
                action === 'delete' ? 'deleted' : 'archived'
              );
              await fetchData();
            } catch (error) {
              console.error(`Error performing ${action}:`, error);
              Alert.alert(t('errors:errorTitle'), t('errors:failedDelete'));
            }
          },
        },
      ]);
    },
    [applySoftFlagToUuids, fetchData, data, t] // submitItems referenced below via hoisting-safe pattern
  );

  // ---------- Bulk actions ----------

  /**
   * Unified bulk action handler: confirms ONCE, then applies to all selected.
   * Supports: 'delete' | 'archive' | 'submit'
   */
  const handleBulkAction = useCallback(
    async (action) => {
      if (!selectedIds.length) return;

      const uuids = resolveUuids(selectedIds);
      if (!uuids.length) return;

      const confirmCopy = {
        delete: {
          title: t('data:confirmAction'),
          message: t('data:confirmBulkDelete', {
            count: uuids.length,
            defaultValue: `Delete ${uuids.length} item(s)?`,
          }),
        },
        archive: {
          title: t('data:confirmAction'),
          message: t('data:confirmBulkArchive', {
            count: uuids.length,
            defaultValue: `Archive ${uuids.length} item(s)?`,
          }),
        },
        submit: {
          title: t('alerts:confirmation'),
          message: t('alerts:submissionConfirm', { count: uuids.length }),
        },
      }[action];

      if (!confirmCopy) return;

      Alert.alert(confirmCopy.title, confirmCopy.message, [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:ok'),
          onPress: async () => {
            if (action === 'submit') {
              const itemsToSubmit = data.filter((d) =>
                selectedIds.includes(d.id)
              );
              await submitItems(itemsToSubmit, { skipConfirm: true });
              return;
            }

            try {
              await applySoftFlagToUuids(
                uuids,
                action === 'delete' ? 'deleted' : 'archived'
              );
              await fetchData();
              clearSelections();
            } catch (error) {
              console.error(`Error performing bulk ${action}:`, error);
              Alert.alert(
                t('errors:errorTitle'),
                t('errors:failedDelete')
              );
            }
          },
        },
      ]);
    },
    [
      selectedIds,
      resolveUuids,
      applySoftFlagToUuids,
      fetchData,
      clearSelections,
      data,
      t,
      // submitItems referenced via stable ref below
    ]
  );

  // ---------- Submission ----------

  const submitItems = useCallback(
    async (itemsToSubmit, { skipConfirm = false } = {}) => {
      const items = Array.isArray(itemsToSubmit)
        ? itemsToSubmit
        : [itemsToSubmit];

      if (!items.length) return;

      const doSubmit = async () => {
        try {
          await handleFormSubmission(items, (id, loading) => {
            if (!isMountedRef.current) return;
            setSubmittingIds((prev) =>
              loading
                ? [...new Set([...prev, id])]
                : prev.filter((x) => x !== id)
            );
          });
        } catch (error) {
          console.error('Submission failed', error);
        } finally {
          if (isMountedRef.current) {
            setSubmittingIds([]);
            clearSelections();
            await fetchData();
          }
        }
      };

      if (skipConfirm) {
        await doSubmit();
        return;
      }

      Alert.alert(
        t('alerts:confirmSubmission'),
        t('alerts:submissionConfirm', { count: items.length }),
        [
          {
            text: t('common:cancel'),
            style: 'cancel',
            onPress: () => console.log('Submission cancelled'),
          },
          { text: t('common:submit'), onPress: doSubmit },
        ],
        { cancelable: false }
      );
    },
    [clearSelections, fetchData, t]
  );

  // ---------- Item interaction ----------

  const actOnData = useCallback(
    (item) => {
      if (item.status.toLowerCase() === 'draft') {
        router.push('/Form/New?fdata_id=' + item.id);
      } else {
        setCurrentData(item);
        router.push(`/Main/`);
      }
    },
    [router, setCurrentData]
  );

  const handleSwipeChange = useCallback((id, isSwiped) => {
    setSwipedItemId((prev) => {
      if (isSwiped) {
        // Close previously opened row
        const prevReset = prev !== null ? resetSwipeRef.current.get(prev) : null;
        if (prevReset && prev !== id) prevReset();
        return id;
      }
      return prev === id ? null : prev;
    });
  }, []);

  const registerResetSwipe = useCallback((id, resetFn) => {
    if (resetFn) resetSwipeRef.current.set(id, resetFn);
    else resetSwipeRef.current.delete(id);
  }, []);

  // ---------- Memoized render ----------

  const renderItem = useCallback(
    ({ item }) => (
      <FormDataItem
        item={item}
        isSubmitting={submittingIds.includes(item.id)}
        isSelected={selectedIds.includes(item.id)}
        toggleSelection={toggleSelection}
        onPress={() => actOnData(item)}
        onAction={(uuid, action) => confirmSingleAction(uuid, action)}
        onSwipeChange={(isSwiped) => handleSwipeChange(item.id, isSwiped)}
        setResetSwipe={(resetFn) => registerResetSwipe(item.id, resetFn)}
      />
    ),
    [
      submittingIds,
      selectedIds,
      toggleSelection,
      actOnData,
      confirmSingleAction,
      handleSwipeChange,
      registerResetSwipe,
    ]
  );

  // ---------- Render ----------

  return (
    <View
      style={[
        styles.pageContainer,
        { paddingBottom: insets.bottom, paddingTop: insets.top },
      ]}
    >
      {selectedIds.length > 0 && (
        <View
          style={[
            lstyles.actionBar,
            {
              top: insets.top,
              backgroundColor: theme.colors.card,
              borderBottomColor: theme.colors.inputBorder,
            },
          ]}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
            <TouchableOpacity onPress={clearSelections}>
              <Ionicons name="arrow-back" size={24} color={theme.colors.text} />
            </TouchableOpacity>
            <Text style={styles.pageTitle}>{selectedIds.length}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
            <TouchableOpacity onPress={toggleSelectAll} style={styles.checkboxRow}>
              <MaterialIcons
                name={allSelected ? 'check-box' : 'check-box-outline-blank'}
                size={26}
                color={theme.colors.text}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleBulkAction('archive')}>
              <MaterialIcons name="archive" size={26} color={theme.colors.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleBulkAction('delete')}>
              <MaterialIcons name="delete" size={26} color={theme.colors.text} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleBulkAction('submit')}>
              <MaterialCommunityIcons
                name="upload-multiple"
                size={26}
                color={theme.colors.text}
              />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {showSearchBar && (
        <View
          style={[
            lstyles.searchBar,
            {
              top: insets.top,
              backgroundColor: theme.colors.card,
              borderBottomColor: theme.colors.inputBorder,
            },
          ]}
        >
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('data:searchPlaceholder')}
            placeholderTextColor={theme.colors.secText}
            style={[styles.textInput, { flex: 1 }]}
            autoFocus
          />
          <Ionicons
            name="close-circle-outline"
            size={30}
            color={theme.colors.text}
            onPress={() => {
              setSearchQuery('');
              setShowSearchBar(false);
            }}
          />
        </View>
      )}

      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingHorizontal: 15,
          paddingVertical: 10,
        }}
      >
        <Text style={[styles.pageTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {currentProject?.title || t('projects:projectDetails')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <TouchableOpacity onPress={() => setShowSearchBar((v) => !v)}>
            <MaterialIcons name="search" size={24} color={theme.colors.text} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={{ flex: 1 }}>
        {showFormStatus ? (
          <ScrollView style={{ padding: 15 }}>
            <Text style={{ paddingVertical: 10, color: theme.colors.secText }}>
              {formStatus}
            </Text>
            <TouchableOpacity
              style={{
                borderRadius: 8,
                paddingHorizontal: 15,
                paddingVertical: 8,
                marginTop: 15,
                backgroundColor: theme.colors.inputBackground,
                borderWidth: 1,
                borderColor: theme.colors.inputBorder,
                alignSelf: 'flex-start',
              }}
              onPress={() => {
                setFormStatus('');
                setShowFormStatus(false);
              }}
            >
              <Text style={styles.buttonText}>{t('common:close')}</Text>
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <FlatList
            data={filteredData}
            renderItem={renderItem}
            keyExtractor={(item) => String(item.id ?? item.uuid)}
            scrollEventThrottle={16}
            contentContainerStyle={lstyles.flatListContent}
            style={lstyles.flatList}
            refreshing={refreshing}
            onRefresh={initialize}
            ListHeaderComponent={<FormDataHeader data={data} />}
            ListEmptyComponent={
              <Text style={{ padding: 20, color: theme.colors.text }}>
                {t('data:noData')}
              </Text>
            }
          />
        )}
      </View>

      {refreshing && filteredData.length === 0 && (
        <View style={lstyles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color={theme.colors.primary} />
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.fab,
          styles.fabContent,
          { backgroundColor: theme.colors.primary },
        ]}
        onPress={() => router.push(`/Form/List?id=${1}`)}
      >
        <MaterialIcons name="add-box" size={24} color="lightgray" />
      </TouchableOpacity>
    </View>
  );
}

const lstyles = StyleSheet.create({
  flatList: {
    flex: 1,
  },
  flatListContent: {
    paddingBottom: 80,
  },
  actionBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 100,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 90,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
  },
});