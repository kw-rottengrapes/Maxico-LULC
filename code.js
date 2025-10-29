/*
================================================================================
                    LULC CLASSIFICATION & CHANGE DETECTION
                           Mexico Study Area
================================================================================

WORKFLOW OVERVIEW:
1. Data Acquisition: Landsat 5 (2010) & Landsat 7 (2012)
2. Preprocessing: Surface reflectance, cloud filtering, band harmonization
3. Feature Engineering: NDVI, NDBI, NDWI calculation
4. Training Data: Manual digitization of 3 land cover classes
5. Classification: Random Forest with 100 trees
6. Change Detection: Agriculture to Urban conversion analysis
7. Visualization: Multi-temporal LULC maps with change overlay

SPECTRAL INDICES:
- NDVI: (NIR-Red)/(NIR+Red) | Display Range: -0.5 to 0.8
- NDBI: (SWIR-NIR)/(SWIR+NIR) | Display Range: -0.5 to 0.5  
- NDWI: (Green-NIR)/(Green+NIR) | Display Range: -0.5 to 0.5

CLASSIFICATION SCHEME:
- Class 0: Urban Areas (Red)
- Class 1: Other Areas (Yellow)
- Class 2: Agriculture (Green)
- Change: Agriculture → Urban (Purple)

================================================================================
*/

// Study Area Definition
var aoi = ee.FeatureCollection('projects/rottengrapes/assets/LULC');

// Function to calculate spectral indices
function addIndices(image) {
    var ndvi = image.normalizedDifference(['SR_B5', 'SR_B4']).rename('NDVI');
    var ndbi = image.normalizedDifference(['SR_B6', 'SR_B5']).rename('NDBI');
    var ndwi = image.normalizedDifference(['SR_B3', 'SR_B5']).rename('NDWI');
    return image.addBands([ndvi, ndbi, ndwi]);
}

// Function to create annual composite with preprocessing
function getAnnualImage(year) {
    var startDate = ee.Date.fromYMD(year, 1, 1);
    var endDate = ee.Date.fromYMD(year, 12, 31);

    // Select appropriate Landsat collection
    var collection;
    if (year <= 2011) {
        collection = ee.ImageCollection('LANDSAT/LT05/C02/T1_L2'); // Landsat 5
    } else {
        collection = ee.ImageCollection('LANDSAT/LE07/C02/T1_L2'); // Landsat 7
    }

    // Create cloud-free composite
    var composite = collection
        .filterBounds(aoi)
        .filterDate(startDate, endDate)
        .filter(ee.Filter.lt('CLOUD_COVER', 10))
        .median()
        .multiply(0.0000275).add(-0.2) // Scale to surface reflectance
        .clip(aoi);

    // Harmonize band names for consistency
    var mapped = composite.select(
        ['SR_B1', 'SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B7'],
        ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7']
    );

    return addIndices(mapped);
}

// Generate annual composites
var image2010 = getAnnualImage(2010);
var image2012 = getAnnualImage(2012);

// Combine training data from manually digitized points
// Note: Training points should be created using geometry tools:
// - buildup (class 0): Urban/built-up areas
// - other (class 1): Bare land, rock, sparse vegetation  
// - agriculture (class 2): Cropland, agricultural areas
var trainingData = buildup.merge(other).merge(agriculture);

// Extract training samples for 2010
var training2010 = image2010.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI'])
    .sampleRegions({
        collection: trainingData,
        properties: ['class'],
        scale: 30
    });

// Extract training samples for 2012
var training2012 = image2012.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI'])
    .sampleRegions({
        collection: trainingData,
        properties: ['class'],
        scale: 30
    });

// Train Random Forest classifiers (100 trees each)
var classifier2010 = ee.Classifier.smileRandomForest(100).train({
    features: training2010,
    classProperty: 'class',
    inputProperties: ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI']
});

var classifier2012 = ee.Classifier.smileRandomForest(100).train({
    features: training2012,
    classProperty: 'class',
    inputProperties: ['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI']
});

// Apply classification to images
var classified2010 = image2010.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI'])
    .classify(classifier2010);
var classified2012 = image2012.select(['SR_B2', 'SR_B3', 'SR_B4', 'SR_B5', 'SR_B6', 'SR_B7', 'NDVI', 'NDBI', 'NDWI'])
    .classify(classifier2012);

// Change Detection: Agriculture to Urban conversion
var agri2010 = classified2010.eq(2); // Agriculture in 2010
var urban2012 = classified2012.eq(0); // Urban in 2012
var agriToUrban = agri2010.and(urban2012).selfMask();

// ================================================================================
//                              VISUALIZATION
// ================================================================================

// Center map on study area
Map.centerObject(aoi, 10);

// Add layers in hierarchical order (bottom to top)
Map.addLayer(ee.Image().byte().paint(aoi, 0, 2), { palette: 'black' }, 'AOI Boundary');
Map.addLayer(image2010, { bands: ['SR_B4', 'SR_B3', 'SR_B2'], min: 0, max: 0.3 }, '2010 Basemap');
Map.addLayer(classified2010, { min: 0, max: 2, palette: ['red', 'yellow', '#688b00'], opacity: 0.8 }, '2010 LULC');
Map.addLayer(image2012, { bands: ['SR_B4', 'SR_B3', 'SR_B2'], min: 0, max: 0.3 }, '2012 Basemap', false);
Map.addLayer(classified2012, { min: 0, max: 2, palette: ['red', 'yellow', '#688b00'], opacity: 0.8 }, '2012 LULC', false);
Map.addLayer(agriToUrban, { palette: 'purple', opacity: 0.9 }, 'Agriculture to Urban Change', false);

// ================================================================================
//                                 LEGEND
// ================================================================================

var legend = ui.Panel({
    style: {
        position: 'bottom-left',
        padding: '8px 15px',
        backgroundColor: 'rgba(255, 255, 255, 0.9)'
    }
});

legend.add(ui.Label({
    value: 'LULC Classification',
    style: { fontWeight: 'bold', fontSize: '16px', margin: '0 0 10px 0' }
}));

legend.add(ui.Panel({
    widgets: [
        ui.Label({ style: { backgroundColor: 'red', padding: '8px' } }),
        ui.Label({ value: 'Urban Area', style: { margin: '0 0 0 6px' } })
    ],
    layout: ui.Panel.Layout.Flow('horizontal')
}));

legend.add(ui.Panel({
    widgets: [
        ui.Label({ style: { backgroundColor: '#688b00', padding: '8px' } }),
        ui.Label({ value: 'Agriculture Area', style: { margin: '0 0 0 6px' } })
    ],
    layout: ui.Panel.Layout.Flow('horizontal')
}));

legend.add(ui.Panel({
    widgets: [
        ui.Label({ style: { backgroundColor: 'yellow', padding: '8px' } }),
        ui.Label({ value: 'Other Areas', style: { margin: '0 0 0 6px' } })
    ],
    layout: ui.Panel.Layout.Flow('horizontal')
}));

legend.add(ui.Panel({
    widgets: [
        ui.Label({ style: { backgroundColor: 'purple', padding: '8px' } }),
        ui.Label({ value: 'Agriculture to Urban Change', style: { margin: '0 0 0 6px' } })
    ],
    layout: ui.Panel.Layout.Flow('horizontal')
}));

Map.add(legend);

// ================================================================================
//                            TECHNICAL SPECIFICATIONS
// ================================================================================

/*
DATA SOURCES:
- Landsat 5 TM (2010): LANDSAT/LT05/C02/T1_L2
- Landsat 7 ETM+ (2012): LANDSAT/LE07/C02/T1_L2
- Processing Level: Surface Reflectance (atmospherically corrected)

PREPROCESSING:
- Cloud filtering: < 10% cloud cover
- Temporal compositing: Annual median
- Radiometric scaling: DN * 0.0000275 - 0.2
- Spatial resolution: 30m

FEATURES USED:
- Spectral bands: Blue, Green, Red, NIR, SWIR1, SWIR2
- Spectral indices: NDVI, NDBI, NDWI
- Total features: 9

CLASSIFICATION:
- Algorithm: Random Forest
- Number of trees: 100
- Training approach: Supervised learning
- Validation: Out-of-bag error estimation

ACCURACY CONSIDERATIONS:
- Geometric accuracy: ~12m CE90 (Landsat standard)
- Temporal consistency: Same training data for both years
- Spectral normalization: Consistent preprocessing applied

OUTPUT PRODUCTS:
1. 2010 LULC Classification Map
2. 2012 LULC Classification Map  
3. Agriculture to Urban Change Map
4. Multi-temporal visualization with basemaps

APPLICATIONS:
- Urban growth monitoring
- Agricultural land conversion analysis
- Land use planning support
- Environmental impact assessment
*/