import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, FlatList, Text, TouchableOpacity, View } from 'react-native';
import { AppHeader } from '../../../components/layout/AppHeader';
import { FormIcons } from '../../../components/layout/FormIcons';
import { ScreenWrapper } from '../../../components/layout/ScreenWrapper';
import { getStyles } from '../../../constants/styles';
import { useTheme } from '../../../context/ThemeContext';
import useProjectStore from '../../../store/projectStore';
import { getFormDefns, select } from '../../../utils/database';

const ListEmptyForms = () => {
    const router = useRouter();
    const { t } = useTranslation();
    const [data, setData] = useState([]);
    const [filteredData, setFilteredData] = useState([]);
    const { currentProject, currentData } = useProjectStore();
    const theme = useTheme();
    const styles = getStyles(theme);

    const fetchData1 = async () => {
        try {
            let childCodes = []
            if (currentData) {
                console.log('no current data')
                const currentDataForm = await select('form_defn', 'form_id = ?', [currentData.form]);

                const childrenString = currentDataForm[0]?.children;
                childCodes = childrenString ? childrenString.split(',').map(code => Number(code.trim())) : [];
            }

            const results = await getFormDefns(currentProject?.project, childCodes);
            console.log('child codes', childCodes)
            setData(results);
            setFilteredData(results);
        } catch (error) {
            console.error('Error fetching data:', error);
            Alert.alert(
                t('errors:errorTitle'),
                t('errors:failedLoad')
            );
        }
    };

    const parseCodes = (childrenString) =>
        childrenString
            ? childrenString
                .split(',')
                .map((code) => Number(code.trim()))
                .filter((code) => !Number.isNaN(code) && code > 0)
            : [];

    const fetchData = async () => {
        try {
            if (!currentProject?.project) {
                setData([]);
                setFilteredData([]);
                return;
            }

            const projectForms = await getFormDefns(currentProject.project);
            let directChildCodes = [];

            if (currentData) {
                const currentDataForm = await select('form_defn', 'form_id = ?', [currentData.form]);
                directChildCodes = parseCodes(currentDataForm[0]?.children);
            }

            const directChildSet = new Set(directChildCodes);

            const taggedForms = projectForms.map((item) => ({
                ...item,
                isRoot: item.form_role === 'ROOT' && item.is_root ? 1 : 0,
                isChildOfCurrentData: directChildSet.has(Number(item.code)) ? 1 : 0,
            }));

            const visibleForms = currentData
                ? taggedForms.filter((item) => item.isChildOfCurrentData === 1)
                : taggedForms;

            setData(visibleForms);
            setFilteredData(visibleForms);
        } catch (error) {
            console.error('Error fetching data:', error);
            Alert.alert(
                t('errors:errorTitle'),
                t('errors:failedLoad')
            );
        }
    };

    useEffect(() => {
        fetchData();
    }, [currentProject?.project, currentData]);

    const renderItem = ({ item }) => {
        const canOpenForm = Boolean(currentData) || item.isRoot === 1;

        return (
            <TouchableOpacity
                key={item.id}
                disabled={!canOpenForm}
                style={[
                    styles.card,
                    { paddingVertical: 15 },
                    !canOpenForm && { opacity: 0.6 },
                ]}
                onPress={() => {
                    if (canOpenForm) {
                        //router.push(`/Form/New?fdefn_id=${item.id}`);

                        router.push({
                            pathname: `/Form/New`,
                            params: {
                                fdefn_id: `${item.id}`,
                                parent_uuid: currentData?.original_uuid,
                            }
                        });
                    }
                }}
            >
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
                    <View
                        style={[
                            styles.avatar,
                            { backgroundColor: theme.colors.primary },
                            { width: 44, height: 44, borderRadius: 22 },
                        ]}
                    >
                        <FormIcons
                            iconName={item.icon}
                            color={theme.colors.text}
                        />
                    </View>

                    <View style={{ marginLeft: 12, flex: 1 }}>
                        <Text style={styles.bodyText}>{item.title}</Text>
                        {item.description && (
                            <Text
                                numberOfLines={2}
                                ellipsizeMode="tail"
                                style={[styles.tiny, { fontSize: 12 }]}
                            >
                                {item.description}
                            </Text>
                        )}
                        <Text style={styles.tiny}>
                            {t('forms:version')}: {item.version}
                        </Text>
                    </View>

                    {canOpenForm && (
                        <MaterialIcons
                            name="keyboard-arrow-right"
                            size={24}
                            color={theme.colors.text}
                        />
                    )}
                </View>
            </TouchableOpacity>
        );
    };


    useEffect(() => {
        fetchData();

        return () => {
            // Optional cleanup when the screen loses focus
        };
    }, []);

    return (
        <ScreenWrapper>
            <AppHeader
                title={t('forms:projectForms')}
                searchEnabled={false}
            />

            <FlatList
                data={filteredData}
                renderItem={renderItem}
                keyExtractor={(item) => item.id.toString()}
                scrollEventThrottle={16}
                contentContainerStyle={styles.scrollContent}
                style={styles.flatList}
                ListEmptyComponent={
                    <Text style={{ padding: 20, color: theme.colors.text }}>
                        {t('data:noData')}
                    </Text>
                }
            />
        </ScreenWrapper>
    );
}

export default ListEmptyForms;