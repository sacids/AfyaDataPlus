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

    const fetchData = async () => {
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

    const renderItem = ({ item }) => {
        return (
            <TouchableOpacity
                key={item.id}
                style={[styles.card, { paddingVertical: 15 }]}
                onPress={() => {
                    if (item.is_root) {
                        router.push(`/Form/New?fdefn_id=${item.id}`)
                    }
                }}
            >
                <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>

                    <View style={[
                        styles.avatar,
                        { backgroundColor: theme.colors.primary },
                        { width: 44, height: 44, borderRadius: 22 }
                    ]}>
                        <FormIcons
                            iconName={item.icon}
                            color={theme.colors.primary}
                        />
                    </View>

                    <View style={{ marginLeft: 12, flex: 1 }}>
                        <Text style={styles.bodyText}>{item.title}</Text>
                        {item.description && (
                            <Text
                                numberOfLines={2}
                                ellipsizeMode="tail"
                                style={[styles.tiny, { fontSize: 12 }]}>
                                {item.description}
                            </Text>
                        )}
                        <Text style={styles.tiny}>
                            {t('forms:version')}: {item.version}
                        </Text>
                    </View>


                    <MaterialIcons
                        name="keyboard-arrow-right"
                        size={24}
                        color={theme.colors.text}
                    />
                </View>
            </TouchableOpacity >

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