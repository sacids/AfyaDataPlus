import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useReducer, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';

import FormDataView from '../../../components/form/FormDataView';
import ProjectDetailView from '../../../components/form/ProjectDetailView';
import ProjectListView from '../../../components/form/ProjectListView';
import { ScreenWrapper } from '../../../components/layout/ScreenWrapper';
import useProjectStore from '../../../store/projectStore';
import { select } from '../../../utils/database';

const initialState = {
    status: 'loading', // 'loading' | 'success' | 'error'
    mode: 'projectList', // 'projectList' | 'projectDetail' | 'formDetail'
    data: null,
    list: [],
    error: null,
};

function screenReducer(state, action) {
    switch (action.type) {
        case 'FETCH_START':
            return { ...state, status: 'loading' };
        case 'SET_PROJECT_LIST':
            return {
                ...state,
                status: 'success',
                mode: 'projectList',
                list: action.payload,
                data: null,
            };
        case 'SET_PROJECT_DETAIL':
            return {
                ...state,
                status: 'success',
                mode: 'projectDetail',
                list: action.payload?.forms || [],
                data: null,
            };
        case 'SET_FORM_DETAIL':
            return {
                ...state,
                status: 'success',
                mode: 'formDetail',
                data: action.payload,
            };
        case 'SET_ERROR':
            return { ...state, status: 'error', error: action.payload };
        default:
            return state;
    }
}

export default function FormDataOrProjectListScreen() {
    const { fdata_id } = useLocalSearchParams();
    const currentProject = useProjectStore((store) => store.currentProject);
    const currentData = useProjectStore((store) => store.currentData);

    const [state, dispatch] = useReducer(screenReducer, initialState);
    const reqSeqRef = useRef(0);

    const targetFormId = currentData?.id ?? fdata_id ?? null;

    const loadScreenData = useCallback(async () => {
        const seq = ++reqSeqRef.current;
        dispatch({ type: 'FETCH_START' });

        try {
            if (targetFormId) {
                const result = await select('form_data', 'id = ?', [targetFormId]);
                if (seq !== reqSeqRef.current) return;

                if (result && result.length > 0) {
                    dispatch({ type: 'SET_FORM_DETAIL', payload: result[0] });
                    return;
                }
            }

            if (currentProject?.project) {
                if (seq !== reqSeqRef.current) return;
                dispatch({ type: 'SET_PROJECT_DETAIL', payload: currentProject });
                return;
            }

            const projectWithStats = await select('projects', 'active = 1 ORDER BY sort_order');
            if (seq !== reqSeqRef.current) return;

            dispatch({ type: 'SET_PROJECT_LIST', payload: projectWithStats || [] });
        } catch (err) {
            if (seq !== reqSeqRef.current) return;
            console.error('Screen initialization error:', err);
            dispatch({ type: 'SET_ERROR', payload: err.message });
        }
    }, [targetFormId, currentProject]);

    useFocusEffect(
        useCallback(() => {
            loadScreenData();
            return () => {
                reqSeqRef.current += 1;
            };
        }, [loadScreenData])
    );

    // If a specific form record is targeted, never show stale projectDetail/projectList
    // while the SQLite row for that ID hasn't been loaded yet.
    const isFormRowReady =
        targetFormId != null &&
        state.mode === 'formDetail' &&
        state.data &&
        String(state.data.id) === String(targetFormId);

    if (state.status === 'loading' || (targetFormId != null && !isFormRowReady)) {
        return (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                <ActivityIndicator size="large" />
            </View>
        );
    }

    return (
        <ScreenWrapper>
            {isFormRowReady && (
                <FormDataView formData={state.data} key={state.data.uuid || state.data.id} />
            )}

            {targetFormId == null && state.mode === 'projectDetail' && (
                <ProjectDetailView project={currentProject} />
            )}

            {targetFormId == null && state.mode === 'projectList' && (
                <ProjectListView projects={state.list} />
            )}
        </ScreenWrapper>
    );
}