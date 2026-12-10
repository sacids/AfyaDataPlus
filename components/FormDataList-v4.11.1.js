// import { Ionicons, MaterialCommunityIcons, MaterialIcons } from '@expo/vector-icons';
// import { useRouter } from 'expo-router';
// import { useCallback, useEffect, useRef, useState } from 'react';
// import { useTranslation } from 'react-i18next';
// import {
//   Alert,
//   FlatList,
//   ScrollView,
//   StyleSheet,
//   Text,
//   TextInput,
//   TouchableOpacity,
//   View
// } from 'react-native';

// import FormDataHeader from '../../../components/FormDataHeader';
// import FormDataItem from '../../../components/FormDataItem';
// import { getFormData, update } from '../../../utils/database';

// import { useSafeAreaInsets } from 'react-native-safe-area-context';
// import { getStyles } from '../../../constants/styles';
// import { useTheme } from '../../../context/ThemeContext';

// import { useFocusEffect } from '@react-navigation/native';
// import { useAuthStore } from '../../../store/authStore';
// import { useFilterStore } from '../../../store/filterStore';
// import useProjectStore from '../../../store/projectStore';
// import { handleFormSubmission } from '../../../utils/services';

// export default function FormDataList() {
//   const router = useRouter();
//   const { t } = useTranslation();
//   const [data, setData] = useState([]);
//   const [menuVisible, setMenuVisible] = useState(false);
//   const [filteredData, setFilteredData] = useState([]);
//   const [selectedIds, setSelectedIds] = useState([]);
//   const [searchQuery, setSearchQuery] = useState('');
//   const [showSearchBar, setShowSearchBar] = useState(false);
//   const [selectAll, setSelectAll] = useState(false);
//   const [swipedItemId, setSwipedItemId] = useState(null);
//   const [getFormStatus, setGetFormStatus] = useState(t('sync:readyToSync'));
//   const [submittingIds, setSubmittingIds] = useState([]);
//   const [showFormStatus, setShowFormStatus] = useState(false);
//   const resetSwipeRef = useRef(null);
//   //const selectedTag = useFilterStore((state) => state.filter);
//   const activeFilter = useFilterStore((state) => state.activeFilter);
//   const { currentProject, setCurrentData, currentData } = useProjectStore();
//   const insets = useSafeAreaInsets();
//   const { user } = useAuthStore()


//   const theme = useTheme();
//   const styles = getStyles(theme);

//   const fetchData = async () => {
//     try {
//       let results = []
//       if (currentData) {
//         results = await getFormData(user?.globalUsername, currentProject?.project, currentData.original_uuid, false);
//       } else {
//         results = await getFormData(user?.globalUsername, currentProject?.project, false);
//       }

//       //console.log('fetchData', JSON.stringify(results, null, 2))


//       setData(results);
//       setFilteredData(results);

//     } catch (error) {
//       console.error('Error fetching data:', error);
//       Alert.alert(
//         t('errors:errorTitle'),
//         t('errors:failedLoad')
//       );
//     }
//   };

//   const toggleSelection = (id) => {
//     setSelectedIds((prev) =>
//       prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
//     );
//   };

//   const toggleSelectAll = () => {
//     if (selectAll) {
//       setSelectedIds([]);
//     } else {
//       setSelectedIds(filteredData.map((item) => item.id));
//     }
//     setSelectAll(!selectAll);
//   };

//   const clearSelections = () => {
//     setSelectedIds([]);
//     setSelectAll(false);
//   };

//   const confirmAndHandleAction = async (uuid, action) => {
//     let message = '';
//     let alertTitle = '';

//     switch (action) {
//       case 'delete':
//         message = t('data:confirmDelete');
//         alertTitle = t('data:confirmAction');
//         break;
//       case 'archive':
//         message = t('data:confirmArchive');
//         alertTitle = t('data:confirmAction');
//         break;
//       case 'submit':
//         message = t('forms:submitForm') + '?';
//         alertTitle = t('alerts:confirmation');
//         break;
//       default:
//         message = t('alerts:confirmation');
//         alertTitle = t('alerts:confirmation');
//     }

//     Alert.alert(alertTitle, message, [
//       { text: t('common:cancel'), style: 'cancel' },
//       {
//         text: t('common:ok'),
//         onPress: async () => {
//           if (action === 'submit') {
//             // Submit logic will be handled elsewhere
//             return;
//           } else {
//             try {
//               await update(
//                 'form_data',
//                 { [action === 'delete' ? 'deleted' : 'archived']: 1 },
//                 'uuid = ?',
//                 [uuid]
//               );
//               await fetchData();
//               clearSelections();
//             } catch (error) {
//               console.error(`Error performing ${action}:`, error);
//               Alert.alert(
//                 t('errors:errorTitle'),
//                 t('errors:failedDelete')
//               );
//             }
//           }
//         },
//       },
//     ]);
//   };

  

//   const handleBulkAction = async (action) => {
//     for (const id of selectedIds) {
//       const item = data.find((d) => d.id === id);
//       if (item) await confirmAndHandleAction(item.uuid, action);
//     }
//   };

//   const handleSwipeChange = (id, isSwiped) => {
//     setSwipedItemId(isSwiped ? id : null);
//   };

//   // In FormDataList.js
//   const doSubmit = async (data = []) => {
//     const itemsToSubmit = Array.isArray(data) ? data : [data];
//     //console.log('do submit', itemsToSubmit)
//     // Pass a callback to handleFormSubmission
//     try {

//       Alert.alert(
//         t('alerts:confirmSubmission'),
//         t('alerts:submissionConfirm', { count: data.length }),
//         [
//           {
//             text: t('common:cancel'),
//             style: 'cancel',
//             onPress: () => console.log('Submission cancelled')
//           },
//           {
//             text: t('common:submit'),
//             onPress: async () => {
//               await handleFormSubmission(itemsToSubmit, (id, loading) => {
//                 setSubmittingIds(prev =>
//                   loading ? [...prev, id] : prev.filter(item => item !== id)
//                 );
//               });
//             }
//           }
//         ],
//         { cancelable: false }
//       );


//       await fetchData();
//     } catch (error) {
//       console.error("Submission failed", error);
//     } finally {
//       clearSelections();
//     }
//   };

//   const actOnData = (item) => {
//     if (item.status.toLowerCase() === 'draft') {
//       router.push('/Form/New?fdata_id=' + item.id);
//     } else {
//       setCurrentData(item);
//       router.push(`/Main/`);
//     }
//   };

//   const renderItem = ({ item }) => (
//     <FormDataItem
//       item={item}
//       isSubmitting={submittingIds.includes(item.id)}
//       isSelected={selectedIds.includes(item.id)}
//       toggleSelection={toggleSelection}
//       onPress={() => actOnData(item)}
//       onLongPress={() => item.status !== 'sent' && doSubmit(item)}
//       onAction={confirmAndHandleAction}
//       onSwipeChange={(isSwiped) => handleSwipeChange(item.id, isSwiped)}
//       setResetSwipe={(resetFn) => (resetSwipeRef.current = resetFn)}
//     />
//   );

//   async function initialize() {
//     try {
//       await fetchData();
//     } catch (error) {
//       console.error('Error during initialization:', error);
//       Alert.alert(
//         t('errors:errorTitle'),
//         t('errors:failedLoad') + ': ' + error.message
//       );
//     }
//   }

//   useFocusEffect(
//     useCallback(() => {
//       initialize();
//       return () => {
//         // Optional cleanup when the screen loses focus
//       };
//     }, [currentProject?.project])
//   );

//   useEffect(() => {
//     initialize();
//     return () => {
//       // Optional cleanup when the screen loses focus
//     };
//   }, []);




//   // useEffect(() => {
//   //   let tempData = [...data];

//   //   // 1. Text Search Filter Processing
//   //   if (searchQuery) {
//   //     const sq = searchQuery.toLowerCase();
//   //     tempData = tempData.filter((item) =>
//   //       item.title && item.title.toLowerCase().includes(sq)
//   //     );
//   //   }

//   //   // 2. Dynamic Tag Store Processing 

//   //   // Inside your data-filtering useEffect hook in FormDataList.js:
//   //   if (activeFilter) {
//   //     const { key, value } = activeFilter;

//   //     if (key === 'archived' && value === true) {
//   //       tempData = tempData.filter((item) => item.archived);
//   //     } else {
//   //       // For all tags other than 'Archived' itself, implicitly hide archived items
//   //       tempData = tempData.filter((item) => !item.archived);

//   //       if (key === 'has_seen' && value === 0) {
//   //         // Isolate items where has_seen is explicitly 0 (Unseen / New)
//   //         tempData = tempData.filter((item) => item.has_seen === 0);
//   //       }
//   //       else if (value !== 'All') {
//   //         // Fallback to normal column matching for string states (e.g. status)
//   //         tempData = tempData.filter((item) =>
//   //           item[key] !== undefined &&
//   //           item[key] !== null &&
//   //           String(item[key]).toLowerCase() === String(value).toLowerCase()
//   //         );
//   //       }
//   //     }
//   //   }

//   //   setFilteredData(tempData);
//   // }, [data, searchQuery, activeFilter]);


//   useEffect(() => {
//     let tempData = [...data];

//     // 1. Text Search Filter Processing
//     if (searchQuery) {
//       const sq = searchQuery.toLowerCase();
//       tempData = tempData.filter((item) =>
//         item.title && item.title.toLowerCase().includes(sq)
//       );
//     }

//     // 2. Dynamic Tag Store Processing 
//     if (activeFilter) {
//       const { key, value, isMetaJson } = activeFilter;

//       if (key === 'archived' && value === true) {
//         tempData = tempData.filter((item) => item.archived);
//       } else {
//         // Implicitly hide archived items for regular tags
//         tempData = tempData.filter((item) => !item.archived);

//         if (key === 'has_seen' && value === 0) {
//           tempData = tempData.filter((item) => item.has_seen === 0);
//         }
//         else if (value !== 'All') {
//           if (isMetaJson || key.startsWith('meta__')) {
//             // Filter based on nested form_data JSON fields (e.g. meta__tag)
//             tempData = tempData.filter((item) =>
//               item.form_data &&
//               item.form_data[key] !== undefined &&
//               String(item.form_data[key]).toLowerCase() === String(value).toLowerCase()
//             );
//           } else {
//             // Fallback to normal column matching for root-level properties (e.g. status)
//             tempData = tempData.filter((item) =>
//               item[key] !== undefined &&
//               item[key] !== null &&
//               String(item[key]).toLowerCase() === String(value).toLowerCase()
//             );
//           }
//         }
//       }
//     }

//     setFilteredData(tempData);
//   }, [data, searchQuery, activeFilter]);

//   return (
//     <View style={[styles.pageContainer, { paddingBottom: insets.bottom, paddingTop: insets.top }]}>
//       {selectedIds.length > 0 && (
//         <View style={[lstyles.actionBar, styles.pageContainer]}>
//           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
//             <TouchableOpacity onPress={clearSelections}>
//               <Ionicons name="arrow-back" size={24} color={theme.colors.text} />
//             </TouchableOpacity>
//             <Text style={styles.pageTitle}>{selectedIds.length}</Text>
//           </View>
//           <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
//             <TouchableOpacity onPress={toggleSelectAll} style={styles.checkboxRow}>
//               <MaterialIcons
//                 name={selectAll ? 'check-box' : 'check-box-outline-blank'}
//                 size={26}
//                 color={theme.colors.text}
//               />
//             </TouchableOpacity>
//             <TouchableOpacity onPress={() => handleBulkAction('archive')}>
//               <MaterialIcons name="archive" size={26} color={theme.colors.text} />
//             </TouchableOpacity>
//             <TouchableOpacity onPress={() => handleBulkAction('delete')}>
//               <MaterialIcons name="delete" size={26} color={theme.colors.text} />
//             </TouchableOpacity>
//             <TouchableOpacity onPress={() => doSubmit(data.filter(item => selectedIds.includes(item.id)))}>
//               <MaterialCommunityIcons name="upload-multiple" size={26} color={theme.colors.text} />
//             </TouchableOpacity>
//           </View>
//         </View>
//       )}

//       {showSearchBar && (
//         <View style={[lstyles.actionBar, styles.pageContainer]}>
//           <TextInput
//             value={searchQuery}
//             onChangeText={setSearchQuery}
//             placeholder={t('data:searchPlaceholder')}
//             placeholderTextColor={theme.colors.secText}
//             style={styles.textInput}
//           />
//           <Ionicons
//             name="close-circle-outline"
//             size={30}
//             color={theme.colors.text}
//             onPress={() => {
//               setSearchQuery('');
//               setShowSearchBar(false);
//             }}
//           />
//         </View>
//       )}

//       <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 15, paddingVertical: 10 }}>
//         <Text
//           style={[styles.pageTitle, { flexShrink: 1 }]}
//           numberOfLines={1}
//         >
//           {currentProject?.title || t('projects:projectDetails')}
//         </Text>
//         <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
//           <TouchableOpacity onPress={() => setShowSearchBar(!showSearchBar)}>
//             <MaterialIcons name='search' size={24} color={theme.colors.text} />
//           </TouchableOpacity>
//         </View>
//       </View>


//       <View style={{ flex: 1 }}>
//         {showFormStatus ? (
//           <ScrollView style={{ padding: 15 }}>
//             <Text style={[{ paddingVertical: 10, color: theme.colors.secText }]}>
//               {getFormStatus}
//             </Text>
//             <TouchableOpacity
//               style={{
//                 borderRadius: 8,
//                 paddingHorizontal: 15,
//                 paddingVertical: 8,
//                 marginTop: 15,
//                 backgroundColor: theme.colors.inputBackground,
//                 borderWidth: 1,
//                 borderColor: theme.colors.inputBorder,
//                 alignSelf: 'flex-start',
//               }}
//               onPress={() => {
//                 setGetFormStatus('');
//                 setShowFormStatus(false);
//               }}
//             >
//               <Text style={styles.buttonText}>{t('common:close')}</Text>
//             </TouchableOpacity>
//           </ScrollView>
//         ) : (
//           <FlatList
//             data={filteredData}
//             renderItem={renderItem}
//             keyExtractor={(item) => item.id.toString()}
//             scrollEventThrottle={16}
//             contentContainerStyle={lstyles.flatListContent}
//             style={lstyles.flatList}
//             ListHeaderComponent={<FormDataHeader data={data} />}
//             ListEmptyComponent={
//               <Text style={{ padding: 20, color: theme.colors.text }}>
//                 {t('data:noData')}
//               </Text>
//             }
//           />
//         )}
//       </View>


//       <TouchableOpacity
//         style={[styles.fab, styles.fabContent, { backgroundColor: theme.colors.primary }]}
//         onPress={() => router.push(`/Form/List?id=${1}`)}
//       >
//         <MaterialIcons name="add-box" size={24} color="lightgray" />
//       </TouchableOpacity>
//     </View>
//   );
// }

// const lstyles = StyleSheet.create({
//   flatList: {
//     flex: 1,
//   },
//   title: {
//     fontSize: 16,
//     fontWeight: 'bold',
//     color: '#f1f1f1',
//   },
//   flatListContent: {
//     paddingBottom: 80,
//   },
//   actionBar: {
//     flexDirection: 'row',
//     justifyContent: 'space-between',
//     alignItems: 'center',
//     paddingHorizontal: 15,
//     paddingTop: 40,
//     paddingBottom: 10,
//     position: 'absolute',
//     top: 0,
//     left: 0,
//     right: 0,
//     zIndex: 100,
//   },
//   actionText: {
//     fontWeight: '600',
//     fontSize: 18,
//   },
//   actionRow: {
//     flexDirection: 'row',
//     justifyContent: 'space-between',
//     alignItems: 'center',
//   },
//   actionIcons: {
//     flexDirection: 'row',
//     gap: 16,
//   },
//   selectRow: {
//     marginTop: 8,
//     flexDirection: 'row',
//   },
//   checkboxRow: {
//     flexDirection: 'row',
//     alignItems: 'center',
//   },
//   searchBar: {
//     paddingHorizontal: 16,
//     paddingTop: 50,
//     paddingBottom: 8,
//     backgroundColor: '#414141',
//     position: 'absolute',
//     top: 0,
//     left: 0,
//     right: 0,
//     zIndex: 80,
//   },
//   searchInput: {
//     backgroundColor: 'white',
//     paddingHorizontal: 12,
//     paddingVertical: 8,
//     borderRadius: 8,
//     borderColor: '#ccc',
//     borderWidth: 1,
//   },
//   fabLabel: {
//     color: 'white',
//     marginLeft: 8,
//     fontWeight: '600',
//   },
//   overlay: {
//     ...StyleSheet.absoluteFillObject,
//     backgroundColor: 'transparent',
//     zIndex: 100,
//     justifyContent: 'flex-start',
//     alignItems: 'flex-end',
//   },
//   menu: {
//     marginTop: 80,
//     marginRight: 15,
//     borderRadius: 6,
//     paddingVertical: 8,
//     paddingHorizontal: 12,
//     width: 190,
//     elevation: 5,
//     zIndex: 101,
//   },
// });