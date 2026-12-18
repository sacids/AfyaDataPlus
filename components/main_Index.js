// import { useFocusEffect, useLocalSearchParams } from 'expo-router';
// import { useCallback, useReducer, useRef } from 'react';
// import { ActivityIndicator, View } from 'react-native';

// import FormDataView from '../../../components/form/FormDataView';
// import ProjectDetailView from '../../../components/form/ProjectDetailView';
// import ProjectListView from '../../../components/form/ProjectListView';
// import { ScreenWrapper } from '../../../components/layout/ScreenWrapper';
// import useProjectStore from '../../../store/projectStore';
// import { select } from '../../../utils/database';

// const initialState = {
//     status: 'loading',
//     mode: 'projectList',
//     data: null,
//     list: [],
//     error: null,
// };

// function screenReducer(state, action) {
//     switch (action.type) {
//         case 'FETCH_START':
//             return { ...state, status: 'loading' };
//         case 'SET_PROJECT_LIST':
//             return { ...state, status: 'success', mode: 'projectList', list: action.payload, data: null };
//         case 'SET_PROJECT_DETAIL':
//             return { ...state, status: 'success', mode: 'projectDetail', list: action.payload?.forms || [], data: null };
//         case 'SET_FORM_DETAIL':
//             return { ...state, status: 'success', mode: 'formDetail', data: action.payload };
//         case 'SET_ERROR':
//             return { ...state, status: 'error', error: action.payload };
//         default:
//             return state;
//     }
// }

// export default function FormDataOrProjectListScreen() {
//     const { fdata_id } = useLocalSearchParams();
//     const currentProject = useProjectStore((store) => store.currentProject);
//     const currentData = useProjectStore((store) => store.currentData);

//     const [state, dispatch] = useReducer(screenReducer, initialState);
//     const reqSeqRef = useRef(0);

//     const targetFormId = fdata_id ?? currentData?.id ?? null;

//     const loadScreenData = useCallback(async () => {
//         const seq = ++reqSeqRef.current;
//         dispatch({ type: 'FETCH_START' });

//         try {
//             if (targetFormId) {
//                 // includeDeleted=true: we want the record view to open even for
//                 // soft-deleted rows (it will show a "deleted" banner instead).
//                 const result = await select(
//                     'form_data',
//                     'id = ?',
//                     [targetFormId],
//                     '*',
//                     false,
//                     true, // includeDeleted
//                 );
//                 if (seq !== reqSeqRef.current) return;

//                 if (result && result.length > 0) {
//                     dispatch({ type: 'SET_FORM_DETAIL', payload: result[0] });
//                     return;
//                 }

//                 console.warn(`[Main] form_data id=${targetFormId} not found; falling back to project view`);
//             }

//             if (currentProject?.project) {
//                 if (seq !== reqSeqRef.current) return;
//                 dispatch({ type: 'SET_PROJECT_DETAIL', payload: currentProject });
//                 return;
//             }

//             const projectWithStats = await select('projects', 'active = 1 ORDER BY sort_order');
//             if (seq !== reqSeqRef.current) return;

//             dispatch({ type: 'SET_PROJECT_LIST', payload: projectWithStats || [] });
//         } catch (err) {
//             if (seq !== reqSeqRef.current) return;
//             console.error('Screen initialization error:', err);
//             dispatch({ type: 'SET_ERROR', payload: err.message });
//         }
//     }, [targetFormId, currentProject]);

//     useFocusEffect(
//         useCallback(() => {
//             loadScreenData();
//             return () => {
//                 reqSeqRef.current += 1;
//             };
//         }, [loadScreenData])
//     );

//     if (state.status === 'loading') {
//         return (
//             <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
//                 <ActivityIndicator size="large" />
//             </View>
//         );
//     }

//     if (state.status === 'error') {
//         return (
//             <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
//                 <ActivityIndicator size="large" />
//             </View>
//         );
//     }

//     const showFormRow =
//         state.mode === 'formDetail' &&
//         state.data &&
//         (targetFormId == null || String(state.data.id) === String(targetFormId));

//     return (
//         <ScreenWrapper>
//             {showFormRow && (
//                 <FormDataView
//                     formData={state.data}
//                     key={state.data.uuid || state.data.id}
//                 />
//             )}

//             {!showFormRow && state.mode === 'projectDetail' && (
//                 <ProjectDetailView project={currentProject} />
//             )}

//             {!showFormRow && state.mode === 'projectList' && (
//                 <ProjectListView projects={state.list} />
//             )}
//         </ScreenWrapper>
//     );
// }